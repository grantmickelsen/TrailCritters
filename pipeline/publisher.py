"""Fetch the public iNaturalist archive used by GBIF and retain its companion fields."""
import argparse
from datetime import date, datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
import json
import re
import tempfile
import time
from urllib.parse import urlsplit
from zipfile import ZipFile

import duckdb
import pandas as pd
import requests

from .build import digest

URL = "https://www.inaturalist.org/observations/gbif-observations-dwca.zip"
RANGE_BYTES = 64 * 1024**2
REQUIRED = {
    "occurrenceID", "inaturalistLogin", "rightsHolder", "eventDate", "informationWithheld",
    "captive", "license", "decimalLatitude", "decimalLongitude", "coordinateUncertaintyInMeters", "taxonID",
}


def download(root, cutoff):
    root.mkdir(parents=True, exist_ok=True)
    with requests.Session() as session:
        response = session.head(URL, allow_redirects=True, timeout=45)
        response.raise_for_status()
        url = urlsplit(response.url)
        if url.scheme != "https" or url.hostname not in {"www.inaturalist.org", "static.inaturalist.org"}:
            raise ValueError("Unexpected publisher archive host")
        modified = parsedate_to_datetime(response.headers["Last-Modified"])
        if not cutoff - timedelta(days=8) <= modified.date() <= cutoff + timedelta(days=14):
            raise ValueError("Publisher archive falls outside the monthly snapshot window")
        etag = response.headers["ETag"]
        size = int(response.headers["Content-Length"])
        if not re.fullmatch(r'"[a-f0-9]+(?:-[0-9]+)?"', etag):
            raise ValueError("Expected the publisher's archive version")
        path = root / ("inat-" + etag.strip('"') + ".zip")
        pin = path.with_suffix(".json")
        if path.exists() and pin.exists():
            source = json.loads(pin.read_bytes())
            if (path.stat().st_size != size or source["etag"] != etag
                    or digest(path) != source["sha256"]):
                raise ValueError("Local publisher archive changed")
            return path, source
        temp = path.with_suffix(".part")
        offset = temp.stat().st_size if temp.exists() else 0
        failures = 0
        while offset < size:
            end = min(offset + RANGE_BYTES, size) - 1
            try:
                with session.get(response.url, headers={"Range": f"bytes={offset}-{end}",
                        "If-Match": etag, "Accept-Encoding": "identity"}, stream=True, timeout=(25, 35)) as body:
                    body.raise_for_status()
                    if (body.status_code != 206 or body.headers.get("ETag") != etag
                            or body.headers.get("Content-Range") != f"bytes {offset}-{end}/{size}"):
                        raise ValueError("Publisher archive changed or returned an unexpected byte range")
                    with temp.open("ab") as out:
                        for block in body.iter_content(4 * 1024**2):
                            out.write(block)
                    if temp.stat().st_size != end + 1:
                        raise requests.RequestException("Incomplete publisher range")
                    failures = 0
            except requests.RequestException:
                failures += 1
                if failures == 6:
                    raise
                time.sleep(2**failures)
            next_offset = temp.stat().st_size if temp.exists() else 0
            if next_offset // (1024**3) > offset // (1024**3):
                print("Downloaded", next_offset // (1024**3), "GiB of publisher archive", flush=True)
            offset = next_offset
        if not temp.exists() or temp.stat().st_size != size:
            raise ValueError("Incomplete publisher archive")
        source = dict(url=URL, etag=etag, modified=modified.isoformat(), sha256=digest(temp))
        temp.replace(path)
        pin.write_text(json.dumps(source), encoding="utf8")
        return path, source


def companion(archive, gbif, dest):
    """Join publisher identities by observation URL after enforcing its public-coordinate flags."""
    with (ZipFile(archive) as z, z.open("observations.csv") as stream,
          tempfile.TemporaryDirectory(dir=dest.parent) as directory, duckdb.connect() as db):
        work = Path(directory)
        db.execute("SET threads=2")
        db.read_parquet(str(gbif)).create_view("gbif")
        db.sql("""
            CREATE TEMP TABLE ids AS SELECT DISTINCT occurrence, lat, lng FROM gbif
            WHERE withheld IS NULL AND generalized IS NULL AND present
              AND accuracy > 0 AND accuracy <= 100 AND license IS NOT NULL
              AND rank IN ('SPECIES', 'SUBSPECIES') AND species IS NOT NULL
              AND isfinite(lat) AND isfinite(lng)
        """)
        bounds = db.sql("SELECT min(lat), max(lat), min(lng), max(lng) FROM ids").fetchone()
        batches = pd.read_csv(stream, usecols=lambda name: name in REQUIRED, chunksize=250000,
                              dtype="object", keep_default_na=False)
        written = 0
        for i, batch in enumerate(batches):
            if not REQUIRED.issubset(batch.columns):
                raise ValueError("Missing required publisher fields")
            db.register("publisher_rows", batch)
            rows = db.sql("""
                SELECT occurrenceID AS occurrence, lower(trim(inaturalistLogin)) AS observer,
                       rightsHolder AS creator, eventDate AS local_event,
                       FALSE AS obscured, NULL::VARCHAR AS geoprivacy,
                       NULL::VARCHAR AS taxon_geoprivacy, TRUE AS wild,
                       CASE trim(trailing '/' FROM license)
                           WHEN 'https://creativecommons.org/licenses/by/4.0' THEN 'cc-by'
                           WHEN 'https://creativecommons.org/licenses/by-nc/4.0' THEN 'cc-by-nc'
                           WHEN 'https://creativecommons.org/publicdomain/zero/1.0' THEN 'cc0'
                       END AS source_license,
                       try_cast(decimalLatitude AS DOUBLE) AS source_lat,
                       try_cast(decimalLongitude AS DOUBLE) AS source_lng,
                       try_cast(coordinateUncertaintyInMeters AS DOUBLE) AS source_accuracy,
                       taxonID AS source_taxon
                FROM publisher_rows
                WHERE informationWithheld = '' AND captive = 'wild'
                  AND trim(inaturalistLogin) <> '' AND eventDate <> ''
                  AND try_cast(decimalLatitude AS DOUBLE) BETWEEN ? - 0.00001 AND ? + 0.00001
                  AND try_cast(decimalLongitude AS DOUBLE) BETWEEN ? - 0.00001 AND ? + 0.00001
            """, params=bounds)
            if rows.count("*").fetchone()[0]:
                rows.write_parquet(str(work / f"part-{i:06}.parquet"))
                written += 1
            if (i + 1) % 100 == 0:
                print("Read", (i + 1) * 250000, "publisher rows", flush=True)
        if not written:
            raise ValueError("No matches in the publisher companion")
        db.read_parquet(str(work / "part-*.parquet")).create_view("publisher")
        joined = db.sql("""
            SELECT DISTINCT p.* FROM publisher p JOIN ids i USING (occurrence)
            WHERE abs(p.source_lat-i.lat) <= 0.00001 AND abs(p.source_lng-i.lng) <= 0.00001
        """)
        joined.create_view("joined")
        if db.sql("SELECT occurrence FROM joined GROUP BY occurrence HAVING count(*) > 1 LIMIT 1").fetchone():
            raise ValueError("Conflicting publisher records for a GBIF observation")
        pending = work / "identity.parquet"
        count = db.sql("SELECT count(*) FROM joined").fetchone()[0]
        db.sql("SELECT * FROM joined ORDER BY occurrence").write_parquet(str(pending))
        pending.replace(dest)
        return count


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", type=Path, default=Path(".inputs"))
    parser.add_argument("--month", type=date.fromisoformat, default=datetime.now(timezone.utc).date().replace(day=1))
    args = parser.parse_args()
    print(download(args.root, args.month)[1], flush=True)
