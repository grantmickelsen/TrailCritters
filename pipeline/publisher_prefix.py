"""Repackage complete members already present in a partial publisher ZIP."""
import argparse
from datetime import datetime
import json
from pathlib import Path
import re
import struct
from zipfile import ZipFile

from .build import digest
from .publisher import URL

MEMBERS = ("eml.xml", "meta.xml", "observations.csv")


def members(stream, available):
    for expected in MEMBERS:
        offset = stream.tell()
        header = stream.read(30)
        if len(header) != 30:
            raise ValueError("Publisher ZIP header is incomplete")
        signature, _, flags, method, mtime, mdate, crc, packed, size, names, extras = struct.unpack(
            "<4s5H3I2H", header)
        name = stream.read(names)
        extra = stream.read(extras)
        if signature != b"PK\x03\x04" or flags != 0 or method != 8 or name != expected.encode():
            raise ValueError(f"Unexpected publisher ZIP header for {expected}")
        if packed == 0xFFFFFFFF or size == 0xFFFFFFFF:
            fields = {}
            cursor = 0
            while cursor + 4 <= len(extra):
                tag, length = struct.unpack_from("<HH", extra, cursor)
                start = cursor + 4
                fields[tag] = extra[start:start + length]
                cursor = start + length
            zip64 = fields.get(1, b"")
            cursor = 0
            if size == 0xFFFFFFFF:
                size, = struct.unpack_from("<Q", zip64, cursor)
                cursor += 8
            if packed == 0xFFFFFFFF:
                packed, = struct.unpack_from("<Q", zip64, cursor)
        end = stream.tell() + packed
        if end > available:
            raise ValueError(f"Publisher ZIP still needs {end - available:,} bytes for {expected}")
        yield (name, method, mtime, mdate, crc, packed, size, offset)
        stream.seek(end)


def recover(prefix, modified):
    match = re.fullmatch(r"inat-([a-f0-9]+(?:-[0-9]+)?)\.part", prefix.name)
    if not match or modified.tzinfo is None:
        raise ValueError("Expected a versioned publisher download and a timezone-aware modification date")
    output = prefix.with_name(prefix.stem + "-observations.zip")
    pending = output.with_suffix(".tmp")
    with prefix.open("rb") as src:
        entries = list(members(src, prefix.stat().st_size))
        cutoff = src.tell()
        src.seek(0)
        with pending.open("wb") as out:
            # Preserve the compressed publisher bytes, local headers and CRCs.
            left = cutoff
            while left:
                block = src.read(min(left, 8 * 1024**2))
                if not block:
                    raise ValueError("Publisher ZIP changed while copying")
                out.write(block)
                left -= len(block)
            central_start = out.tell()
            for name, method, mtime, mdate, crc, packed, size, offset in entries:
                extra = struct.pack("<HHQQQ", 1, 24, size, packed, offset)
                out.write(struct.pack("<4s6H3I5H2I", b"PK\x01\x02", 45, 45, 0, method, mtime, mdate,
                    crc, 0xFFFFFFFF, 0xFFFFFFFF, len(name), len(extra), 0, 0, 0, 0, 0xFFFFFFFF))
                out.write(name)
                out.write(extra)
            zip64_end = out.tell()
            count = len(entries)
            out.write(struct.pack("<4sQ2H2I4Q", b"PK\x06\x06", 44, 45, 45, 0, 0, count, count,
                zip64_end - central_start, central_start))
            out.write(struct.pack("<4sIQI", b"PK\x06\x07", 0, zip64_end, 1))
            out.write(struct.pack("<4s4H2IH", b"PK\x05\x06", 0, 0, count, count,
                zip64_end - central_start, 0xFFFFFFFF, 0))
    with ZipFile(pending) as archive:
        if tuple(archive.namelist()) != MEMBERS:
            raise ValueError("The repackaged archive has unexpected members")
        archive.read("eml.xml")
        archive.read("meta.xml")
        with archive.open("observations.csv") as records:
            if not records.readline().startswith(b"id,occurrenceID,"):
                raise ValueError("Unexpected publisher observation header")
        member = archive.getinfo("observations.csv")
        print(f"Prepared {member.compress_size:,} compressed observation bytes for CRC validation during ingestion", flush=True)
    info = dict(url=URL, etag='"' + match[1] + '"', modified=modified.isoformat(),
                members=list(MEMBERS), sha256=digest(pending))
    output.with_suffix(".json").write_text(json.dumps(info), encoding="utf8")
    pending.replace(output)
    return output


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("prefix", type=Path)
    parser.add_argument("--modified", type=datetime.fromisoformat, required=True)
    args = parser.parse_args()
    print(recover(args.prefix, args.modified))
