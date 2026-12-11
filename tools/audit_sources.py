"""Small public API and archive checks. Keep rows in memory and print counts only."""

import json
import struct
import urllib.request
import xml.etree.ElementTree as ET
import zlib

GBIF = "https://api.gbif.org/v1"
INAT = "50c9509d-22c7-4a22-a47d-8c48425ef4a7"
EBIRD = "4fa7b334-ce0d-4e88-aaae-2e0c138d049e"
ARCHIVE = "https://hosted-datasets.gbif.org/ebird/ebird2025.zip"


def fetch_json(url):
    with urllib.request.urlopen(url, timeout=60) as response:
        return json.load(response)


def sample(key):
    dataset = fetch_json(f"{GBIF}/dataset/{key}")
    print(dataset["title"], dataset["pubDate"], dataset["doi"], dataset["license"])
    query = f"stateProvince=California&country=US&year=2025&datasetKey={key}&limit=40"
    rows = fetch_json(f"{GBIF}/occurrence/search?{query}")["results"]
    if not rows or any(row["datasetKey"] != key for row in rows):
        raise ValueError("Unexpected GBIF sample")
    print("Rows", len(rows))
    for field in ("eventID", "samplingProtocol", "coordinateUncertaintyInMeters",
                  "informationWithheld", "dataGeneralizations", "recordedByIDs"):
        print(field, sum(bool(row.get(field)) for row in rows))
    return rows


def check_privacy(rows):
    ids = [row["occurrenceID"].rsplit("/", 1)[-1] for row in rows]
    if not all(value.isdecimal() for value in ids):
        raise ValueError("Unexpected iNaturalist identifier format")
    url = "https://api.inaturalist.org/v1/observations?id=" + ",".join(ids) + "&per_page=100"
    records = {str(item["id"]): item for item in fetch_json(url)["results"]}
    clear = obscured = accurate = stable = 0
    for key, row in zip(ids, rows):
        item = records.get(key, {})
        stable += isinstance((item.get("user") or {}).get("id"), int)
        if item.get("obscured") is True and row.get("informationWithheld"):
            obscured += 1
        if (item.get("obscured") is False
                and all(field in item and item[field] in (None, "open")
                        for field in ("geoprivacy", "taxon_geoprivacy"))
                and not row.get("informationWithheld") and not row.get("dataGeneralizations")):
            clear += 1
            accurate += 0 < (row.get("coordinateUncertaintyInMeters") or 0) <= 100
    print("Stable public account IDs", stable)
    print("Clear in both sources", clear, "of which 0 < uncertainty <= 100 m", accurate)
    print("Obscured with information withheld", obscured)


def check_archive():
    # meta.xml precedes the data in the 2025 ZIP. Only request its first 64 KiB.
    request = urllib.request.Request(ARCHIVE, headers={"Range": "bytes=0-65535"})
    with urllib.request.urlopen(request, timeout=60) as response:
        if response.status != 206:
            raise ValueError("Expected byte-range support")
        prefix = response.read(65536)
    name = b"meta.xml"
    header = struct.Struct("<4s5H3I2H")
    start = prefix.index(name) - header.size
    signature, _, flags, compression, _, _, checksum, size, _, length, extra = header.unpack_from(prefix, start)
    if signature != b"PK\x03\x04" or flags & 9 or compression != 8 or length != len(name):
        raise ValueError("Archive layout changed, review the source")
    offset = start + header.size + length + extra
    xml = zlib.decompressobj(-15).decompress(prefix[offset:offset + size], 1 << 20)
    if zlib.crc32(xml) != checksum:
        raise ValueError("Invalid archive metadata checksum")
    for table in ET.fromstring(xml):
        fields = [field.attrib["term"].rsplit("/", 1)[-1] for field in table.findall("{*}field")]
        print(table.findtext(".//{*}location"), ", ".join(fields))


if __name__ == "__main__":
    check_privacy(sample(INAT))
    sample(EBIRD)
    check_archive()
