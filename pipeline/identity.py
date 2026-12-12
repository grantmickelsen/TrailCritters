"""Convert dated, public-coordinate iNaturalist CSV exports into a private companion."""
import argparse
import csv
import json
from pathlib import Path
import tempfile

import duckdb

from .build import digest


FIELDS = {"id", "user_id", "user_login", "user_name", "observed_on", "time_observed_at",
          "geoprivacy", "taxon_geoprivacy", "coordinates_obscured", "captive_cultivated",
          "license", "latitude", "longitude", "positional_accuracy", "taxon_id"}


def convert(folder, dest):
    paths = sorted(folder.glob("*.csv"))
    if not paths:
        raise ValueError("No iNaturalist CSV exports in " + str(folder))
    with tempfile.TemporaryDirectory(dir=dest.parent) as temporary, duckdb.connect() as db:
        tables = []
        for i, path in enumerate(paths):
            with path.open(encoding="utf-8-sig", newline="") as stream:
                header = next(csv.reader(stream))
            if not FIELDS.issubset(header) or len(header) != len(set(header)):
                raise ValueError("Missing or duplicate export columns in " + path.name)
            table = f"export_{i}"
            db.read_csv(str(path), header=True, all_varchar=True).select(
                ", ".join(sorted(FIELDS))).create_view(table)
            tables.append(table)
        db.sql(" UNION ALL ".join("SELECT * FROM " + table for table in tables)).create_view("exports")
        db.sql("""
            SELECT 'https://www.inaturalist.org/observations/' || id AS occurrence,
                   user_id AS observer, coalesce(user_name,user_login) AS creator,
                   CASE WHEN regexp_matches(time_observed_at,'(Z|[+-][0-9]{2}:?[0-9]{2})$')
                        THEN time_observed_at ELSE observed_on END AS local_event,
                   lower(coordinates_obscured)='true' AS obscured, geoprivacy, taxon_geoprivacy,
                   lower(captive_cultivated)='false' AS wild, lower(license) AS source_license,
                   try_cast(latitude AS DOUBLE) AS source_lat, try_cast(longitude AS DOUBLE) AS source_lng,
                   try_cast(positional_accuracy AS DOUBLE) AS source_accuracy, taxon_id AS source_taxon
            FROM exports
            WHERE regexp_full_match(id,'[1-9][0-9]*') AND regexp_full_match(user_id,'[1-9][0-9]*')
              AND lower(coordinates_obscured) IN ('true','false')
              AND lower(captive_cultivated) IN ('true','false')
        """).create_view("companion")
        if db.sql("SELECT count(*) FROM companion").fetchone()[0] == 0:
            raise ValueError("No usable export rows")
        if db.sql("SELECT occurrence FROM companion GROUP BY occurrence HAVING count(*)>1 LIMIT 1").fetchone():
            raise ValueError("Overlapping occurrence IDs in export files")
        temp = Path(temporary) / "identity.parquet"
        db.sql("SELECT * FROM companion ORDER BY occurrence").write_parquet(str(temp))
        temp.replace(dest)
    return {p.name: digest(p) for p in paths}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--folder", type=Path, default=Path(".inputs/inaturalist"))
    parser.add_argument("--out", type=Path, default=Path(".inputs/identity.parquet"))
    args = parser.parse_args()
    hashes = convert(args.folder, args.out)
    print(json.dumps({"exports": hashes, "identitySha256": digest(args.out)}, indent=2))
