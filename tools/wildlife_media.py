"""Build small wildlife thumbnails from the pinned GBIF multimedia export."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from zipfile import ZipFile

import duckdb
from PIL import Image, ImageOps
import requests
from requests.adapters import HTTPAdapter
from urllib3.exceptions import HTTPError
from urllib3.util.retry import Retry

from pipeline.build import digest
from pipeline.thumbnails import GROUPS, PHOTO_BYTES

PHOTO = re.compile(r"https://inaturalist-open-data[.]s3[.]amazonaws[.]com/photos/(\d+)/original[.](jpe?g|png)", re.I)
RIGHTS = {
    "creativecommons.org/publicdomain/zero/1.0": ("CC0 1.0", "https://creativecommons.org/publicdomain/zero/1.0/"),
    "creativecommons.org/licenses/by/4.0": ("CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/"),
}
USER_AGENT = "TrailCritters/1.0 (https://github.com/grantmickelsen/TrailCritters)"


def animal_species(release):
    return {sid: (s["scientific"], s["group"])
            for file in sorted(release.glob("species-*.json"))
            for sid, s in json.loads(file.read_bytes()).items() if s["group"] in GROUPS}


def observations(snapshot, species):
    with duckdb.connect() as db:
        db.read_parquet(str(snapshot / "occurrences.parquet")).create_view("occurrences")
        db.read_parquet(str(snapshot / "identity.parquet")).create_view("identity")
        rows = db.execute("""
            WITH candidates AS (
                SELECT o.species, o.occurrence,
                       row_number() OVER (PARTITION BY o.species, i.observer ORDER BY o.date DESC, o.occurrence) AS observer_rank,
                       o.date
                FROM occurrences o JOIN identity i USING (occurrence)
                WHERE o.species IN (SELECT unnest(?)) AND o.date IS NOT NULL
                  AND o.wild AND i.wild AND o.present AND i.obscured IS FALSE
                  AND coalesce(i.geoprivacy,'open')='open' AND coalesce(i.taxon_geoprivacy,'open')='open'
                  AND o.withheld IS NULL AND o.generalized IS NULL AND o.accuracy > 0 AND o.accuracy <= 100
            )
            SELECT occurrence, species, row_number() OVER (
                PARTITION BY species ORDER BY observer_rank, date DESC, occurrence
            ) AS choice FROM candidates QUALIFY choice <= 100
        """, [list(species)]).fetchall()
    return {url.encode(): (sid, rank) for url, sid, rank in rows}


def candidates(archive, selected):
    match = {}
    with ZipFile(archive) as z:
        with z.open("occurrence.txt") as source:
            columns = source.readline().rstrip(b"\r\n").split(b"\t")
            occurrence = columns.index(b"occurrenceID")
            species = columns.index(b"speciesKey")
            for line in source:
                beginning = line.split(b"\t", occurrence + 1)
                item = selected.get(beginning[occurrence])
                if item:
                    # Check the accepted species on the actual GBIF row being joined.
                    fields = line.split(b"\t", species + 1)
                    if fields[species].rstrip(b"\r\n") == item[0].encode():
                        match[fields[0]] = item
        print(f"Matched {len(match):,} public, wild observation records to GBIF", flush=True)

        by_species = defaultdict(dict)
        owners = defaultdict(set)
        with z.open("multimedia.txt") as source:
            columns = source.readline().rstrip(b"\r\n").decode().split("\t")
            indices = [columns.index(key) for key in ("type", "identifier", "creator", "rightsHolder", "license")]
            for line in source:
                item = match.get(line.split(b"\t", 1)[0])
                if not item:
                    continue
                values = line.rstrip(b"\r\n").decode().split("\t")
                if len(values) != len(columns):
                    continue
                kind, url, creator, holder, license = [values[i] for i in indices]
                photo = PHOTO.fullmatch(url)
                sid, rank = item
                if kind != "StillImage" or not photo:
                    continue
                number, extension = photo.groups()
                owners[number].add(sid)
                rights = RIGHTS.get(license.removeprefix("https://").removeprefix("http://").rstrip("/"))
                creator = " ".join((creator or holder).split())
                if not rights or not creator or len(creator) > 250 or "<" in creator or ">" in creator:
                    continue
                choices = by_species[sid]
                medium = f"https://inaturalist-open-data.s3.amazonaws.com/photos/{number}/medium.{extension}"
                photo_license, license_url = rights
                candidate = (rank, int(number), dict(source=medium, creator=creator,
                             license=photo_license, licenseUrl=license_url, modification="Cropped and resized"))
                if number not in choices or candidate[:2] < choices[number][:2]:
                    choices[number] = candidate

    shortlist = {}
    for sid, choices in by_species.items():
        ordered = sorted((row for number, row in choices.items() if len(owners[number]) == 1),
                         key=lambda row: row[:2])
        per_observation = {}
        for rank, _, photo in ordered:
            per_observation.setdefault(rank, photo)
        shortlist[sid] = list(per_observation.values())[:5]
    return shortlist


def download(photo, session):
    with session.get(photo["source"], timeout=(10, 15), stream=True) as response:
        response.raise_for_status()
        if not response.headers.get("Content-Type", "").startswith("image/"):
            raise ValueError("Photo did not return an image")
        data = response.raw.read(2 * 1024**2 + 1)
    if len(data) > 2 * 1024**2:
        raise ValueError("Source image is too large")
    with Image.open(BytesIO(data)) as source:
        if min(source.size) < 96 or max(source.size) > 1200:
            raise ValueError("Source dimensions are outside thumbnail bounds")
        picture = ImageOps.fit(ImageOps.exif_transpose(source).convert("RGB"), (192, 192), Image.Resampling.LANCZOS)
    for quality in (77, 65, 55):
        output = BytesIO()
        picture.save(output, "WEBP", quality=quality, method=4)
        if output.tell() <= PHOTO_BYTES:
            return output.getvalue()
    raise ValueError("Photo exceeds the thumbnail byte budget")


def write_json(path, data):
    content = json.dumps(data, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(content)
    temporary.replace(path)


def acquire(release, snapshot, archive, output):
    species = animal_species(release)
    inputs = json.loads((release / "meta.json").read_bytes())["inputs"]
    for path in (snapshot / "occurrences.parquet", snapshot / "identity.parquet", archive):
        if not inputs.get(path.name) or digest(path) != inputs[path.name]:
            raise ValueError(f"Input does not match this release: {path.name}")
    output.mkdir(parents=True, exist_ok=True)
    cache = output / "candidates.json"
    if cache.exists():
        state = json.loads(cache.read_bytes())
        if state["release"] != release.name or state["archive"] != archive.name:
            raise ValueError("Use a different output folder for a different release or archive")
        choices = state["photos"]
    else:
        selected = observations(snapshot, species)
        choices = candidates(archive, selected)
        write_json(cache, dict(release=release.name, archive=archive.name, photos=choices))
    print(f"Found licensed candidates for {sum(bool(rows) for rows in choices.values()):,} of {len(species):,} animals", flush=True)
    converted = output / "files"
    converted.mkdir(exist_ok=True)
    results_file = output / "photos.json"
    done = json.loads(results_file.read_bytes()) if results_file.exists() else {}
    review = output / "photo-exclusions.json"
    excluded = set(json.loads(review.read_bytes())) if review.exists() else set()
    for sid in excluded:
        done.pop(sid, None)
    pending = [(sid, choices[sid]) for sid in sorted(choices) if choices[sid] and sid not in done and sid not in excluded]

    def batch(items):
        records = {}
        with requests.Session() as session:
            session.headers["User-Agent"] = USER_AGENT
            session.mount("https://", HTTPAdapter(max_retries=Retry(
                total=2, backoff_factor=0.3, status_forcelist=(429, 500, 502, 503, 504))))
            for sid, photos in items:
                for photo in photos:
                    try:
                        data = download(photo, session)
                    except (requests.RequestException, HTTPError, OSError, ValueError):
                        continue
                    (converted / f"photo-{sid}.webp").write_bytes(data)
                    records[sid] = dict(photo, scientific=species[sid][0], hash=sha256(data).hexdigest())
                    break
        return records

    with ThreadPoolExecutor(max_workers=8) as executor:
        for i, records in enumerate(executor.map(batch, (pending[i:i + 24] for i in range(0, len(pending), 24))), 1):
            done.update(records)
            write_json(results_file, done)
            if i % 10 == 0 or i * 24 >= len(pending):
                print(f"Prepared {len(done):,} thumbnails ({min(i * 24, len(pending)):,} of {len(pending):,} attempted this run)", flush=True)
    write_json(results_file, done)
    for group in sorted(GROUPS):
        total = Counter(group for _, group in species.values())[group]
        found = sum(species[sid][1] == group for sid in done)
        print(f"{group}: {found:,}/{total:,}", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--release", type=Path, required=True)
    parser.add_argument("--snapshot", type=Path, required=True)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    acquire(args.release, args.snapshot, args.archive, args.out)
