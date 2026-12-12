"""Statewide GBIF frequencies and an independently privacy-checked trail calibration."""
import argparse
from collections import Counter, defaultdict
import csv
from datetime import datetime, timezone
import hashlib
from itertools import groupby
import json
from pathlib import Path
import time

import duckdb
import numpy as np
import requests
import shapely
from pyproj import Transformer

from .build import digest
from .calibration import TRAILS, checklists, compare
from .dwca import extract, GROUP
from .evidence import LA, RULES
from .review_geometry import rows as trail_rows

# The archived trail lines and public observations are both in geographic coordinates.
# Pin the California Albers conversion independently of installed datum grids.
project = Transformer.from_pipeline(
    "+proj=pipeline +step +proj=unitconvert +xy_in=deg +xy_out=rad "
    "+step +proj=aea +lat_0=0 +lon_0=-120 +lat_1=34 +lat_2=40.5 "
    "+x_0=0 +y_0=-4000000 +ellps=GRS80"
).transform

FIELDS = ("id,obscured,geoprivacy,taxon_geoprivacy,captive,quality_grade,user.id,"
          "observed_on,time_observed_at,taxon.id,license_code,geojson,positional_accuracy")


def geometries(folder):
    ids, regions, parts, owners = [], [], [], []
    selected = []
    for trail in trail_rows(folder):
        tid = trail["id"]
        i = len(ids)
        ids.append(tid)
        regions.append(trail["region"])
        for line in trail["lines"]:
            xs, ys = project(*np.asarray(line).T)
            xy = np.round(np.column_stack([xs, ys]), 3)
            # Tiny envelopes keep the long-distance routes out of unrelated queries.
            for start in range(0, len(xy)-1, 24):
                piece = shapely.LineString(xy[start:start+25])
                parts.append(piece)
                owners.append(i)
                if tid in TRAILS:
                    selected.append(piece)
    if not set(TRAILS).issubset(ids):
        raise ValueError("Calibration trail IDs changed")
    return ids, regions, np.asarray(owners), shapely.STRtree(parts), shapely.STRtree(selected)


def eligible(db, parquet):
    db.read_parquet(str(parquet)).create_view("raw")
    db.sql(f"""
        SELECT *, {GROUP} AS bio_group FROM raw
        WHERE rank IN ('SPECIES','SUBSPECIES') AND species IS NOT NULL AND scientific IS NOT NULL
          AND present AND withheld IS NULL AND generalized IS NULL AND accuracy > 0 AND accuracy <= 100
          AND isfinite(lat) AND isfinite(lng) AND license IS NOT NULL AND creator IS NOT NULL
          AND regexp_full_match(occurrence,'https://www[.]inaturalist[.]org/observations/[0-9]+')
          AND ({GROUP}) IS NOT NULL
    """).create_view("eligible")


def candidates(db, folder):
    ids, regions, owners, all_lines, focal = geometries(folder)
    focal_regions = {tid: region for tid, region in zip(ids, regions) if tid in TRAILS}
    # Recheck every assignment to the fixed twelve trails. A deterministic 1/512
    # statewide comparison sample supplies out-of-trail priors without bulk API scraping.
    cursor = db.execute("""SELECT occurrence, species, scientific, bio_group, inat_taxon, license,
                         lng, lat, (hash(occurrence) % 512=0) AS statewide FROM eligible""")
    result = {}
    while batch := cursor.fetchmany(50000):
        xs, ys = project([r[6] for r in batch], [r[7] for r in batch])
        points = shapely.points(np.round(xs, 3), np.round(ys, 3))
        nearby = focal.query(points, predicate="dwithin", distance=100)[0]
        indices = np.union1d(nearby, np.flatnonzero([r[8] for r in batch])).astype(int)
        if not len(indices):
            continue
        local_hits, parts = all_lines.query(points[indices], predicate="dwithin", distance=100)
        distances = shapely.distance(points[indices[local_hits]], all_lines.geometries[parts])
        best = {}
        near_sites = defaultdict(dict)
        for local, part, mm in zip(local_hits, parts, np.rint(distances * 1000).astype(int)):
            owner = owners[part]
            # Shared routes and reversed lines routinely tie at observation precision.
            choice = (mm, ids[owner], owner)
            if local not in best or choice < best[local]:
                best[local] = choice
            if ids[owner] in TRAILS:
                by_site = near_sites[local]
                by_site[ids[owner]] = min(mm, by_site.get(ids[owner], mm))
        for local, (minimum, tid, owner) in best.items():
            i = indices[local]
            url, sid, scientific, group, taxon, license, lng, lat, sampled = batch[i]
            oid = int(url.rsplit("/", 1)[1])
            sites = sorted(site for site, mm in near_sites.get(local, {}).items() if mm == minimum)
            if not sampled and not sites:
                continue
            result[oid] = dict(trail=tid, region=regions[owner], species=sid,
                               scientific=scientific, group=group, taxon=taxon, license=license,
                               lng=lng, lat=lat, sampled=sampled, sites=sites)
    return result, focal_regions


def verify(row, item, cutoff):
    if item is None:
        return "absent"
    if (item.get("obscured") is not False or any(key not in item or item[key] not in (None, "open")
            for key in ("geoprivacy", "taxon_geoprivacy"))):
        return "privacy"
    if item.get("captive") is not False or item.get("quality_grade") != "research":
        return "status"
    codes = {"cc-by": "CC BY", "cc-by-nc": "CC BY-NC", "cc0": "CC0"}
    if codes.get(item.get("license_code")) != row["license"]:
        return "license"
    if str((item.get("taxon") or {}).get("id")) != row["taxon"]:
        return "taxon"
    xy = (item.get("geojson") or {}).get("coordinates", [])
    if (len(xy) != 2 or abs(xy[0]-row["lng"]) > 0.00001 or abs(xy[1]-row["lat"]) > 0.00001
            or not 0 < (item.get("positional_accuracy") or 0) <= 100):
        return "location"
    observer = (item.get("user") or {}).get("id")
    if type(observer) is not int or observer <= 0:
        return "observer"
    try:
        timed = item.get("time_observed_at")
        when = datetime.fromisoformat(timed or item["observed_on"])
        if timed and not when.tzinfo:
            return "date"
        day = when.astimezone(LA).date() if timed else when.date()
        start = cutoff.replace(year=cutoff.year-5)
        if not (start <= when < cutoff if timed else start.date() <= day < cutoff.date()):
            return "window"
    except (ValueError, TypeError, KeyError):
        return "date"
    return observer, day.isoformat()


def public_batches(ids, cache):
    cache.mkdir(exist_ok=True, parents=True)
    with requests.Session() as session:
        for start in range(0, len(ids), 200):
            batch = ids[start:start+200]
            values = ",".join(map(str, batch))
            key = hashlib.sha256((FIELDS + values).encode()).hexdigest()
            path = cache / (key + ".json")
            if not path.exists():
                for attempt in range(5):
                    time.sleep(1.1 if attempt == 0 else min(60, 2**attempt * 2))
                    try:
                        response = session.get("https://api.inaturalist.org/v2/observations",
                            params=dict(id=values, fields=FIELDS, per_page=200), timeout=60)
                    except requests.RequestException:
                        if attempt == 4:
                            raise
                        continue
                    if response.status_code == 429:
                        time.sleep(max(60, int(response.headers.get("Retry-After", "60"))))
                    elif response.status_code < 500:
                        break
                response.raise_for_status()
                payload = response.json()
                items = payload["results"]
                if (len(items) != payload["total_results"] or len(set(r["id"] for r in items)) != len(items)
                        or not {r["id"] for r in items}.issubset(batch)):
                    raise ValueError("Unexpected iNaturalist page or truncated batch")
                temp = path.with_suffix(".part")
                temp.write_bytes(response.content)
                temp.replace(path)
            yield batch, {r["id"]:r for r in json.loads(path.read_bytes())["results"]}, digest(path)


def write_summary(out, summary, report):
    leaders = {}
    with (out/"statewide-species.csv").open("w", newline="", encoding="utf8") as stream:
        writer = csv.writer(stream)
        writer.writerow(["group", "rank", "scientific_name", "occurrences", "gbif_species_key"])
        for group, rows in groupby(summary["rankings"], key=lambda r: r["group"]):
            previous_count, rank = None, 0
            for position, row in enumerate(rows, start=1):
                leaders.setdefault(group, row)
                if row["records"] != previous_count:
                    rank = position
                previous_count = row["records"]
                writer.writerow([group, rank, row["scientific"], row["records"], row["species_id"]])
    lines = ["# California wildlife rankings", "",
        f"The five-year window ending {summary['cutoff'][:10]} (exclusive) contains "
        f"{summary['rawRecords']:,} GBIF records. The statewide frequency ranking includes "
        f"{summary['eligibleRecords']:,} publicly reported occurrences across "
        f"{len(summary['rankings']):,} species in the guide's seven groups. "
        f"[GBIF download](https://doi.org/{summary['doi']})", "",
        "## Most recorded species by group", "",
        "| Group | Species | Occurrences |", "|---|---|---:|"]
    lines += [f"| {group} | *{r['scientific']}* | {r['records']:,} |" for group,r in leaders.items()]
    lines += ["", "Counts reflect reports submitted in California. Differences in observer effort affect the order.",
        "", "## Twelve trail comparisons", "",
        f"Of {report['candidates']:,} candidate observations, {report['verified']:,} passed the independent "
        "iNaturalist checks. The trail scores use distinct observer-days within each wildlife group. "
        "Regional or statewide comparison rates use a deterministic 1-in-512 sample of occurrences.", "",
        "| Trail | Leading species in score order | Listed as present | Park inventory |",
        "|---|---|---:|---|"]
    for t in report["trails"]:
        names = ", ".join(f"*{r['scientific']}* ({r['checklist']})" for r in t["top"])
        lines.append(f"| {t['trail']} | {names or 'No eligible species'} | {t['matched']}/{len(t['top'])} "
                     f"| [{t['park']}]({t['source']['url']}) |")
    lines += ["", "Where routes share a path, the comparison includes observations equally close to the named trail "
              "and another mapped route, measured to the nearest millimetre. Each observer-day counts once per focal trail. "
              "The JSON separates records assigned to the trail by the guide's ID rule from records on shared geometry."]
    lines += ["", "Each comparison uses up to five scored animal species. Park inventories establish "
        "park-level plausibility. An unmatched name needs further review, especially for invertebrates. "
        "The JSON report includes visit counts, scores, exclusions and reference checksums.", ""]
    (out/"summary.md").write_text("\n".join(lines),encoding="utf8")


def review(job_path, folder, lists, out):
    job = json.loads(job_path.read_bytes())
    archive = job_path.parent / (job["key"] + ".zip")
    if digest(archive) != job["sha256"]:
        raise ValueError("Unverified GBIF archive")
    cutoff = datetime.fromisoformat(job_path.stem.removeprefix("gbif-")).replace(tzinfo=timezone.utc)
    work = job_path.parent / ("review-" + job["key"])
    work.mkdir(exist_ok=True)
    parquet = work / "gbif.parquet"
    pin = work / "gbif-digests.json"
    saved = json.loads(pin.read_bytes()) if pin.is_file() else {}
    if not (parquet.is_file() and saved.get("archive") == job["sha256"]
            and saved.get("parser") == digest(Path(__file__).with_name("dwca.py"))
            and saved.get("parquet") == digest(parquet)):
        extract(archive, parquet)
        pin.write_text(json.dumps(dict(archive=job["sha256"], parquet=digest(parquet),
            parser=digest(Path(__file__).with_name("dwca.py")))))
    out.mkdir(exist_ok=True, parents=True)
    with duckdb.connect() as db:
        eligible(db, parquet)
        totals = db.sql("""SELECT bio_group, species, scientific, count(distinct occurrence) AS records
            FROM eligible GROUP BY ALL ORDER BY bio_group,records DESC,scientific,species""").fetchall()
        summary = dict(doi=job["doi"], sha256=job["sha256"], cutoff=cutoff.isoformat(),
            method="Distinct California GBIF occurrences by species and taxonomic group. Public GBIF records with positive uncertainty up to 100 m, no withholding or generalization, attribution and eligible licenses. Counts reflect reporting effort.",
            rawRecords=db.sql("SELECT count(*) FROM raw").fetchone()[0],
            eligibleRecords=sum(t[3] for t in totals),
            rankings=[dict(group=g, species_id=s, scientific=n, records=c) for g,s,n,c in totals])
        if job.get("totalRecords") and summary["rawRecords"] != job["totalRecords"]:
            raise ValueError("Archive count disagrees with GBIF download metadata")
        (out/"statewide-species.json").write_text(json.dumps(summary,ensure_ascii=False),encoding="utf8")
        rows, regions = candidates(db,folder)
    print("Checking", len(rows), "observation IDs", flush=True)
    rejection = Counter()
    visits = defaultdict(set)
    sampled = defaultdict(set)
    shared_comparison_visits = defaultdict(set)
    record_counts = Counter()
    labels = {}
    hashes = []
    verified = 0
    for batch, items, sha in public_batches(sorted(rows),work/"privacy"):
        hashes.append(sha)
        for key in batch:
            row = rows[key]
            result = verify(row,items.get(key),cutoff)
            if isinstance(result,str):
                rejection[result] += 1
                continue
            verified += 1
            tid, sid, group = row["trail"], row["species"], row["group"]
            labels[sid] = row
            visit = (tid, *result)
            for site in row["sites"]:
                record_counts[site,"assigned" if site == tid else "shared"] += 1
                for label in (sid,group):
                    visits[site,label].add(result)
                    shared_comparison_visits[site,label].add(visit)
            for label in (sid,group):
                if row["sampled"]:
                    for area in (row["region"],"*"):
                        sampled[area,label].add(visit)
    scores = defaultdict(list)
    for (tid,sid),detections in list(visits.items()):
        if sid not in labels:
            continue
        label = labels[sid]
        group = label["group"]
        k,n = len(detections),len(visits[tid,group])
        region = regions[tid]
        for area in (region,"*"):
            others = len(sampled[area,group] - shared_comparison_visits[tid,group])
            hits = len(sampled[area,sid] - shared_comparison_visits[tid,sid])
            if others >= RULES["comparisonVisits"]:
                break
        rate = hits/others if others else k/n
        base = (k + RULES["prior"]*rate)/(n + RULES["prior"])
        scores[tid].append(dict(species_id=sid,group=group,scientific=label["scientific"],k=k,n=n,base=base))
    assignments = hashlib.sha256()
    for oid, row in sorted(rows.items()):
        assignments.update(f"{oid}\t{row['trail']}\t{','.join(row['sites'])}\n".encode())
    report = dict(doi=job["doi"], geometry=folder.name.removesuffix(".jsonl.gz"),
        assignmentSha256=assignments.hexdigest(), checkedAt=datetime.now(timezone.utc).isoformat(),
        candidates=len(rows), verified=verified, exclusions=dict(rejection),
        privacyBatchDigest=hashlib.sha256("".join(hashes).encode()).hexdigest(),
        method="All eligible GBIF observations nearest each of 12 preselected trails within 100 m, including routes tied to the nearest millimetre. Rechecked against public iNaturalist identity, privacy, location, taxon, status and license. Local scores use distinct observer-days within taxonomic group. Leave-trail-out comparison rates use a 1/512 statewide occurrence sample. Checklist presence is park-scale and does not validate abundance or trail-level presence.",
        trails=compare(scores,checklists(lists)))
    for trail in report["trails"]:
        trail["assignedRecords"] = record_counts[trail["trailId"], "assigned"]
        trail["sharedRecords"] = record_counts[trail["trailId"], "shared"]
    (out/"trail-calibration.json").write_text(json.dumps(report,indent=2),encoding="utf8")
    write_summary(out,summary,report)
    print("Verified",verified,"observations;",len(report["trails"]),"trails",flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--job",type=Path,required=True)
    parser.add_argument("--geometry",type=Path,required=True)
    parser.add_argument("--lists",type=Path,required=True)
    parser.add_argument("--out",type=Path,required=True)
    args = parser.parse_args()
    review(args.job,args.geometry,args.lists,args.out)
