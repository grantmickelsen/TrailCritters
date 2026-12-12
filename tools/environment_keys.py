"""Regenerate the renderer's LANDFIRE type groups and GIBS legend lookups."""
import csv
import json
import re
import xml.etree.ElementTree as ET
from pathlib import Path

import requests


def palette(layer):
    url = f"https://gibs.earthdata.nasa.gov/colormaps/v1.3/MODIS_{layer}.xml"
    response = requests.get(url, timeout=30)
    response.raise_for_status()
    result = {}
    for entry in ET.fromstring(response.content).iter("ColorMapEntry"):
        if entry.get("transparent") != "false":
            continue
        rgb = int.from_bytes(bytes(map(int, entry.get("rgb").split(","))), "big")
        values = [float(n) for n in re.findall(r"[0-9.]+", entry.get("value"))]
        result[rgb] = round(sum(values) / len(values) / (100 if layer != "NDVI" else 1), 4)
    return result


if __name__ == "__main__":
    source = requests.get("https://landfire.gov/sites/default/files/CSV/LF2025/LF2025_EVT.csv", timeout=30)
    source.raise_for_status()
    groups = dict(conifer=[], mixed=[], broadleaf=[], deciduous=[], riparian=[], desert=[], dunes=[],
                  bedrock=[], badlands=[])
    for row in csv.DictReader(source.content.decode("latin1").splitlines()):
        value, form = int(row["VALUE"]), row["EVT_PHYS"]
        name = row["EVT_NAME"].lower()
        for group, terms in {"desert": ("desert", "mojave", "sonoran", "chihuahuan"),
                             "dunes": ("dune", "sandy beach"),
                             "bedrock": ("bedrock", "scree", "cliff and canyon"),
                             "badlands": ("badland",)}.items():
            if any(term in name for term in terms):
                groups[group].append(value)
        if form == "Riparian":
            groups["riparian"].append(value)
        if row["EVT_LF"] != "Tree":
            continue
        if row["EVT_SBCLS"].startswith("Deciduous"):
            groups["deciduous"].append(value)
        group = {"Conifer": "conifer", "Conifer-Hardwood": "mixed"}.get(form, "broadleaf")
        groups[group].append(value)
    result = dict(**groups, ndvi=palette("NDVI"), snow=palette("NDSI_Snow_Cover"))
    Path("src/environment-keys.json").write_text(json.dumps(result, separators=(",", ":")) + "\n")
