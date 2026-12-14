"""Build the local place list from the 2026 Census Gazetteer downloads.

Pass the California Places text file and the national ZCTA ZIP file as inputs.
Source: https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.2026.html
"""

import argparse
from collections import Counter
from csv import DictReader
from io import TextIOWrapper
import json
from math import cos, radians
from pathlib import Path
from zipfile import ZipFile


def coordinates(row):
    return [round(float(row[field]), 5) for field in ("INTPTLONG", "INTPTLAT")]


def places(places_path, zcta_path):
    with places_path.open(encoding="utf-8-sig") as source:
        cities = [(r["NAME"].rsplit(" ", 1)[0], *coordinates(r), r["FUNCSTAT"] == "A")
                  for r in DictReader(source, delimiter="|")]
    counts = Counter(name for name, *_ in cities)
    reference_cities = [row for row in cities if row[-1] and counts[row[0]] == 1]
    for name, lng, lat, _ in cities:
        row = [name, lng, lat]
        if counts[name] > 1:
            scale = cos(radians(lat))
            nearest = min(reference_cities, key=lambda c: ((c[1] - lng) * scale)**2 + (c[2] - lat)**2)
            row.append(nearest[0])
        yield row
    with ZipFile(zcta_path) as archive:
        with TextIOWrapper(archive.open(archive.namelist()[0]), encoding="utf-8-sig") as source:
            for record in DictReader(source, delimiter="|"):
                code = record["GEOID"]
                if "900" <= code[:3] <= "961":
                    yield [code, *coordinates(record)]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("places", type=Path)
    parser.add_argument("zcta", type=Path)
    args = parser.parse_args()
    rows = (json.dumps(row, ensure_ascii=False, separators=(",", ":")) for row in places(args.places, args.zcta))
    Path(__file__).with_name("california-places.json").write_text("[\n" + ",\n".join(rows) + "\n]\n", encoding="utf-8")
