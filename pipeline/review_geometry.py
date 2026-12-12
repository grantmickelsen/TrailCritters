"""Package only public trail identities, source references and lines for monthly comparisons."""
import argparse
import gzip
import json
from pathlib import Path

from .build import digest, encode


def rows(source):
    if source.is_file():
        with gzip.open(source, "rt", encoding="utf8") as stream:
            header = json.loads(next(stream))
            if header.get("format") != "trailcritters-calibration-geometry-v1":
                raise ValueError("Unrecognized geometry archive")
            for line in stream:
                yield json.loads(line)
        return
    meta = json.loads((source/"meta.json").read_bytes())
    index = json.loads((source/meta["manifest"]).read_bytes())
    for name in sorted(set(index["trail"].values())):
        path = source/name
        if digest(path) != meta["hashes"][name]:
            raise ValueError("Trail shard hash mismatch")
        yield from json.loads(path.read_bytes()).values()


def pack(source, dest):
    header = dict(format="trailcritters-calibration-geometry-v1", release=source.name,
                  attribution="© OpenStreetMap contributors and USGS National Digital Trails",
                  license="https://opendatacommons.org/licenses/odbl/1-0/")
    with dest.open("wb") as output, gzip.GzipFile(filename="",fileobj=output,mode="wb",mtime=0) as stream:
        stream.write(encode(header)+b"\n")
        for trail in rows(source):
            stream.write(encode({k:trail[k] for k in ("id","region","name","sources","lines")})+b"\n")
    print(dest, digest(dest))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("dest", type=Path)
    args = parser.parse_args()
    pack(args.source,args.dest)
