"""Transfer repeated posting geometry once and restore the reviewed archive bytes."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import gzip
from hashlib import sha256
import json
import os
from pathlib import Path
import re
import zlib


RECIPE = "posting-transfer.bin"
ARCHIVE = re.compile(r"posting-pack-[0-9]+[.]bin")
MAX_ARCHIVE = 8 * 1024 ** 2


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def catalog(site):
    data = site / "data"
    release = json.loads((data / "current.json").read_bytes())["release"]
    if not re.fullmatch(r"ca-[a-z0-9-]+", release):
        raise ValueError("Unexpected Pages release")
    folder = data / release
    metadata = json.loads((folder / "meta.json").read_bytes())
    if metadata["release"] != release:
        raise ValueError("Release identity mismatch")
    index = json.loads((folder / metadata["manifest"]).read_bytes())
    return release, folder, metadata, index


def archive_ranges(index):
    archives = {}
    for entries in index["postings"].values():
        for entry in entries:
            if "range" not in entry or not ARCHIVE.fullmatch(entry["path"]):
                raise ValueError("Compact transport requires packed species postings")
            archives.setdefault(entry["path"], set()).add(tuple(entry["range"]))
    for name, ranges in archives.items():
        offset = 0
        for start, length in sorted(ranges):
            if start != offset or not 10 < length <= MAX_ARCHIVE:
                raise ValueError("Unexpected posting range layout")
            offset += length
        if offset > MAX_ARCHIVE:
            raise ValueError(f"Oversize posting archive {name}")
    return {name: sorted(ranges) for name, ranges in sorted(archives.items())}


def compact(site, snapshot):
    release, folder, metadata, index = catalog(site)
    archives = archive_ranges(index)
    if not archives:
        raise ValueError("No posting archives to compact")
    recipes = {}
    for i, (name, ranges) in enumerate(archives.items(), 1):
        source = (folder / name).read_bytes()
        if sha256(source).hexdigest() != metadata["hashes"][name] or sum(length for _, length in ranges) != len(source):
            raise ValueError(f"Unverified source posting archive {name}")
        parts = []
        for offset, length in ranges:
            packed = source[offset:offset+length]
            rows = json.loads(gzip.decompress(packed))
            if isinstance(rows, list):
                sid = rows[0]["species_id"]
                parts.append([packed[:10].hex(), sid, next(reversed(rows[0])) == "lines", [row["id"] for row in rows]])
            else:
                parts.append([packed[:10].hex(), None, False,
                              {sid: [row["id"] for row in part] for sid, part in rows.items()}])
        recipes[name] = parts
        if i % 75 == 0:
            print(f"Prepared {i:,} of {len(archives):,} posting archive recipes", flush=True)
    output = snapshot / "data" / release
    output.mkdir(parents=True)
    for path in folder.iterdir():
        if path.name not in archives:
            os.link(path, output / path.name)
    (snapshot / "data/current.json").write_bytes(encode({"release": release}))
    terrain = snapshot / "terrain" / release
    terrain.mkdir(parents=True)
    for path in (site / "terrain" / release).iterdir():
        os.link(path, terrain / path.name)
    (snapshot / RECIPE).write_bytes(gzip.compress(encode({
        "release": release, "zlib": zlib.ZLIB_RUNTIME_VERSION, "archives": recipes,
    }), compresslevel=2, mtime=0))
    print(f"Prepared compact snapshot for {release}", flush=True)


def hydrate(site, check=False):
    release, folder, metadata, index = catalog(site)
    recipe = json.loads(gzip.decompress((site / RECIPE).read_bytes()))
    archives = archive_ranges(index)
    if (recipe["release"] != release or recipe["archives"].keys() != archives.keys()
            or recipe["zlib"] != zlib.ZLIB_RUNTIME_VERSION):
        raise ValueError("Posting archive recipe or compression version mismatch")
    trails = {}
    for name in set(index["trail"].values()):
        trails.update(json.loads((folder / name).read_bytes()))
    if trails.keys() != index["trail"].keys():
        raise ValueError("Incomplete trail shards")
    fields = ("id", "name", "area", "anchor", "bounds", "region", "rich")
    by_trail = {tid: ({k: trail[k] for k in fields}, encode(trail["lines"]),
                     {row["species_id"]: row for row in trail["rows"]}) for tid, trail in trails.items()}

    def part(sid, ids, at_end):
        payloads = []
        for tid in ids:
            basic, geometry, reports = by_trail[tid]
            # Both emitted layouts use the same row values. Keep the location
            # of the geometry key so restoration preserves the byte ranges.
            row = encode(dict(**basic, **reports[sid]))
            if at_end:
                payloads.append(row[:-1] + b',"lines":' + geometry + b"}")
            else:
                prefix, key, suffix = row.partition(b',"n":')
                if not key:
                    raise ValueError("Posting lacks a visit count")
                payloads.append(prefix + b',"lines":' + geometry + key + suffix)
        return b"[" + b",".join(payloads) + b"]"

    def restore(name):
        packed = bytearray()
        for (offset, length), (header, sid, at_end, ids) in zip(
            archives[name], recipe["archives"][name], strict=True
        ):
            if offset != len(packed) or not re.fullmatch(r"1f8b08[0-9a-f]{14}", header):
                raise ValueError("Invalid posting range or gzip header")
            if sid is None:
                raw = b"{" + b",".join(encode(key) + b":" + part(key, ids[key], False) for key in sorted(ids)) + b"}"
            else:
                raw = part(sid, ids, at_end)
            compressed = gzip.compress(raw, compresslevel=2, mtime=0)
            if len(compressed) != length:
                raise ValueError(f"Posting size changed during restoration: {name}")
            packed.extend(bytes.fromhex(header))
            packed.extend(compressed[10:])
        if sha256(packed).hexdigest() != metadata["hashes"][name]:
            raise ValueError(f"Posting archive checksum mismatch: {name}")
        if not check:
            (folder / name).write_bytes(packed)

    with ThreadPoolExecutor(max_workers=6) as pool:
        for n, _ in enumerate(pool.map(restore, archives), 1):
            if n % 75 == 0:
                print(f"Verified {n:,} of {len(archives):,} reconstructed posting archives", flush=True)
    if not check:
        (site / RECIPE).unlink()
    print(f"Verified all {len(archives):,} posting archives byte for byte", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    package = commands.add_parser("compact")
    package.add_argument("site", type=Path)
    package.add_argument("snapshot", type=Path)
    restore = commands.add_parser("hydrate")
    restore.add_argument("site", type=Path)
    restore.add_argument("--check", action="store_true")
    args = parser.parse_args()
    if args.action == "compact":
        compact(args.site, args.snapshot)
    else:
        hydrate(args.site, args.check)
