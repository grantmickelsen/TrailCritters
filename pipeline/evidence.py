"""Only aggregates and rights records cross the publication boundary."""
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
import json
import math
from pathlib import Path
from zoneinfo import ZoneInfo

from shapely.geometry import Point
from .geometry import TrailIndex, project

RULES = json.loads(Path("scoring.json").read_text())
LA = ZoneInfo("America/Los_Angeles")
INAT = "50c9509d-22c7-4a22-a47d-8c48425ef4a7"
EBIRD = "4fa7b334-ce0d-4e88-aaae-2e0c138d049e"
GROUPS = ["Mammals", "Birds", "Reptiles", "Amphibians", "Insects", "Plants", "Fungi"]
RIGHTS = {"CC0", "CC BY", "CC BY-NC"}


def admit(row, cutoff, taxa):
    if row.get("dataset") not in (INAT, EBIRD):
        return "dataset"
    if row.get("license") not in RIGHTS or not row.get("url") or not row.get("creator"):
        return "rights"
    if row.get("public") is not True or row.get("withheld") or row.get("generalized"):
        return "privacy"
    if row.get("wild") is not True or row.get("present") is not True:
        return "status"
    if not row.get("occurrence"):
        return "identity"
    species = taxa.get(row.get("species"))
    if not species or species["group"] not in GROUPS:
        return "taxon"
    if row["dataset"] == EBIRD:
        if not row.get("checklist") or row.get("stationary") is not True or species["group"] != "Birds":
            return "checklist"
    elif not row.get("observer"):
        return "observer"
    try:
        if not (0 < float(row["accuracy"]) <= 100 and -180 <= float(row["lng"]) <= 180
                and -90 <= float(row["lat"]) <= 90):
            return "location"
    except (ValueError, KeyError, TypeError):
        return "location"
    try:
        start = cutoff.replace(year=cutoff.year-5)
        when = datetime.fromisoformat(row["date"])
        if when.tzinfo:
            if not start <= when < cutoff:
                return "window"
        elif not start.date() <= date.fromisoformat(row["date"]) < cutoff.date():
            return "window"
    except (ValueError, KeyError, TypeError):
        return "date"
    return None


@lru_cache(maxsize=50000)
def sun(day, anchor):
    from suncalc import get_times
    noon = datetime.combine(day, datetime.min.time(), tzinfo=LA) + timedelta(hours=12)
    times = get_times(noon.astimezone(timezone.utc).replace(tzinfo=None), *anchor)
    return [times[k].to_pydatetime(warn=False).replace(tzinfo=timezone.utc) for k in ("sunrise", "sunset")]


def band(when, anchor):
    rise, setting = sun(when.date(), tuple(anchor))
    half = timedelta(minutes=30)
    if rise-half <= when < rise+half:
        return 0
    if rise+half <= when < setting-half:
        return 1
    if setting-half <= when < setting+half:
        return 2
    return 3


def profile(hits, totals, boost=False):
    k, n = sum(hits), sum(totals)
    if k < RULES["profileDetections"] or n < RULES["profileVisits"]:
        return None
    prior = RULES["binPrior"]
    rates = [(a + prior*k/n)/(b+prior) if b else 0 for a, b in zip(hits, totals)]
    if boost:
        rates[3] *= RULES["nightBoost"]
    best = max(rates)
    return dict(factors=[rate/best if rate else 1 for rate in rates],
                support=[bool(x) for x in totals], best=rates.index(best))


def richness(n, counts):
    return sum(1 - math.comb(n-k, 10)/math.comb(n, 10) for k in counts)


def aggregate(trails, taxa, records, cutoff, habitat=lambda point: None, statewide=None):
    index = TrailIndex(trails)
    seen, counts, excluded, coverage = set(), Counter(), Counter(), Counter()
    by_trail, latest, rights = defaultdict(set), {}, defaultdict(dict)
    bins = defaultdict(Counter)
    stats = defaultdict(set)
    for t in taxa.values():
        t.update(profiles={}, habitats=Counter())
    for obs in records:
        reason = admit(obs, cutoff, taxa)
        if reason:
            excluded[reason] += 1
            continue
        source = "iNaturalist" if obs["dataset"] == INAT else "eBird"
        uid = (source, obs["occurrence"])
        if uid in seen:
            excluded["duplicate"] += 1
            continue
        seen.add(uid)
        point = Point(project(float(obs["lng"]), float(obs["lat"])))
        trail = index.nearest(point)
        if trail is None:
            excluded["distance"] += 1
            continue
        tid, region, sid = trail["id"], trail["region"], obs["species"]
        group = taxa[sid]["group"]
        when = datetime.fromisoformat(obs["date"])
        timed = when.tzinfo is not None
        day = when.astimezone(LA).date() if timed else when.date()
        visit = (source, tid, (obs["observer"], day) if source == "iNaturalist"
                 else obs.get("shared") or obs["checklist"])
        by_trail[tid].add(sid)
        cover = habitat(point)
        if cover:
            taxa[sid]["habitats"][cover] += 1
        ref = {key: obs[key] for key in ("creator", "url", "license")}
        rights[tid][obs["url"]] = ref
        if (source == "iNaturalist" and cutoff.date()-timedelta(days=RULES["recentDays"]) <= day < cutoff.date()
                and ((tid,sid) not in latest or day > latest[tid,sid][0])):
            latest[tid,sid] = day, ref["url"]
        stats[source,group,"visits"].add(visit)
        stats[source,group,"species"].add(sid)
        periods = [("month", day.month-1)]
        if timed:
            periods.append(("time", band(when.astimezone(LA), trail["anchor"])))
        for label in ("all", group, sid):
            if (visit, label) not in seen:
                seen.add((visit,label))
                for area in (tid, region, "*"):
                    counts[area,label] += 1
            if label != "all":
                for kind, slot in periods:
                    if (visit,label,kind,slot) not in seen:
                        seen.add((visit,label,kind,slot))
                        for area in (region, "*"):
                            bins[area,label,kind][slot] += 1
    ranked = defaultdict(list)
    for trail in trails:
        tid, region = trail["id"], trail["region"]
        rows, recent = [], []
        for sid in sorted(by_trail.get(tid, [])):
            taxon = taxa[sid]
            group = taxon["group"]
            k, n = counts[tid,sid], counts[tid,group]
            area = region if counts[region,group]-n >= RULES["comparisonVisits"] else "*"
            others = counts[area,group]-n
            rate = (counts[area,sid]-k)/others if others else k/n
            base = (k + RULES["prior"]*rate)/(n + RULES["prior"])
            few = n < 10 or k < 3
            coverage["sparse"] += int(few)
            row = dict(species_id=sid, k=k, n=n, base=base, few=few, recent=None, reference=None)
            if base < RULES["thresholds"][0] and (tid,sid) in latest:
                day, url = latest[tid,sid]
                recent.append((-day.toordinal(), sid, row, day.isoformat()[:7], url))
            rows.append(row)
            for area in ("*", region):
                if area in taxon["profiles"]:
                    continue
                profiles = {}
                for kind, length in (("month",12), ("time",4)):
                    boost = kind == "time" and (group == "Amphibians" or taxon.get("order") in ("Strigiformes", "Chiroptera"))
                    profiles[kind] = profile(*[[bins[area,key,kind][i] for i in range(length)]
                                               for key in (sid,group)], boost)
                taxon["profiles"][area] = profiles
        for _, _, row, month, url in sorted(recent)[:5]:
            row.update(recent=month, reference=url)
        trail.update(rows=rows, rich=False, visits=counts[tid,"all"])
        if trail["visits"] >= 10:
            ranked[region].append((-richness(trail["visits"], [r["k"] for r in rows]),tid,trail))
    for region in ranked.values():
        for _, _, trail in sorted(region)[:len(region)//10]:
            trail["rich"] = True
    coverage.update({"trails":len(trails), "withRecords":len(by_trail), "withoutRecords":len(trails)-len(by_trail),
                     "visits":counts["*","all"], "species":len({s for ids in by_trail.values() for s in ids})})
    coverage.update({"/".join(key):len(value) for key,value in stats.items()})
    if statewide is not None:
        for sid, taxon in taxa.items():
            k = counts["*",sid]
            if k:
                group = taxon["group"]
                statewide.append(dict(species_id=sid, scientific=taxon["scientific"], group=group,
                                      detections=k, groupVisits=counts["*",group]))
        statewide.sort(key=lambda r: (r["group"], -r["detections"], r["scientific"], r["species_id"]))
    return dict(coverage), dict(excluded), {k:list(v.values()) for k,v in rights.items()}
