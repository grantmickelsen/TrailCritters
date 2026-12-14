"""Carry a verified Pages build to the repository's credentialed hosted runner."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from hashlib import file_digest
import json
from pathlib import Path, PurePosixPath
import re
from shutil import copyfileobj
import stat
from zipfile import ZIP_DEFLATED, ZipFile


CHUNK = 512 * 1024**2
MAX_FILE = 24 * 1024**2
MAX_FILES = 18000
MANIFEST = "site-transfer.json"


def sha(path):
    with path.open("rb") as stream:
        return file_digest(stream, "sha256").hexdigest()


def pack(site, archive_dir):
    archive_dir.mkdir(parents=True, exist_ok=True)
    files = sorted((path for path in site.rglob("*") if path.is_file()), key=lambda path: path.relative_to(site).as_posix())
    chunks, batch, batch_bytes = [], [], 0
    for path in files:
        size = path.stat().st_size
        if path.is_symlink() or size > MAX_FILE:
            raise ValueError(f"Unexpected deploy asset: {path.relative_to(site)}")
        if batch and batch_bytes + size > CHUNK:
            chunks.append(batch)
            batch, batch_bytes = [], 0
        batch.append(path)
        batch_bytes += size
    if batch:
        chunks.append(batch)
    if not 0 < len(files) <= MAX_FILES:
        raise ValueError("Deployment asset count is outside the Pages staging budget")

    def write_chunk(job):
        number, paths = job
        name = f"site-{number:02}.zip"
        output = archive_dir / name
        temporary = output.with_suffix(".part")
        with ZipFile(temporary, "w", compression=ZIP_DEFLATED, compresslevel=1) as archive:
            for path in paths:
                archive.write(path, path.relative_to(site).as_posix())
        temporary.replace(output)
        result = {"name": name, "sha256": sha(output), "size": output.stat().st_size}
        print(f"Packed {name}: {result['size']:,} bytes", flush=True)
        return result

    with ThreadPoolExecutor(max_workers=3) as pool:
        archives = list(pool.map(write_chunk, enumerate(chunks)))
    release = json.loads((site / "data/current.json").read_bytes())["release"]
    result = {"release": release, "files": len(files), "archives": archives}
    (archive_dir / MANIFEST).write_text(json.dumps(result, indent=2) + "\n", encoding="utf8")
    print(f"Transfer manifest SHA-256: {sha(archive_dir / MANIFEST)}", flush=True)


def restore(archive_dir, site, expected_hash):
    manifest = archive_dir / MANIFEST
    if sha(manifest) != expected_hash:
        raise ValueError("Staged transfer manifest does not match the reviewed checksum")
    config = json.loads(manifest.read_bytes())
    site.mkdir(parents=True, exist_ok=False)
    seen = set()
    for part in config["archives"]:
        name = part["name"]
        if not re.fullmatch(r"site-\d+[.]zip", name):
            raise ValueError("Unexpected transfer archive name")
        file = archive_dir / name
        if file.stat().st_size != part["size"] or sha(file) != part["sha256"]:
            raise ValueError(f"Unexpected bytes for {name}")
        with ZipFile(file) as archive:
            for info in archive.infolist():
                path = PurePosixPath(info.filename)
                kind = stat.S_IFMT(info.external_attr >> 16)
                if (info.is_dir() or path.is_absolute() or not path.parts or "\\" in info.filename
                        or any(segment in {".", ".."} for segment in path.parts)
                        or kind not in (0, stat.S_IFREG) or path in seen or info.file_size > MAX_FILE):
                    raise ValueError(f"Invalid asset in {name}: {info.filename}")
                seen.add(path)
                if len(seen) > MAX_FILES:
                    raise ValueError("Staged deployment exceeds the asset count budget")
                dest = site.joinpath(*path.parts)
                dest.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(info) as source, dest.open("xb") as output:
                    copyfileobj(source, output, length=1024**2)
        print(f"Verified and restored {name}", flush=True)
    release = json.loads((site / "data/current.json").read_bytes())["release"]
    if len(seen) != config["files"] or release != config["release"]:
        raise ValueError("Restored site differs from the reviewed release")


def ui_path(name):
    return (name in {"index.html", "sw.js", "data/current.json"}
            or re.fullmatch(r"assets/[A-Za-z0-9][A-Za-z0-9_.-]*", name)
            or re.fullmatch(r"place-trails-v1/(?:places|ca-[a-z0-9-]+)[.]bin", name)
            or re.fullmatch(r"trail-guides-v1/ca-[a-z0-9-]+/(?:index-[0-9]+[.]json|guides-[0-9]+[.]bin)", name))


def patch(site, archive, expected_hash):
    if sha(archive) != expected_hash:
        raise ValueError("Frontend patch checksum mismatch")
    with ZipFile(archive) as update:
        removals = json.loads(update.read("remove.json"))
        files = [entry for entry in update.infolist() if entry.filename != "remove.json"]
        if (not isinstance(removals, list) or any(not ui_path(name) for name in removals)
                or not files or any(not ui_path(entry.filename) or entry.file_size > MAX_FILE for entry in files)
                or len(set(update.namelist())) != len(update.namelist())):
            raise ValueError("Unexpected content in frontend patch")
        for name in removals:
            (site / name).unlink()
        for entry in files:
            destination = site / entry.filename
            destination.parent.mkdir(parents=True, exist_ok=True)
            with update.open(entry) as reader, destination.open("wb") as writer:
                copyfileobj(reader, writer, length=1024**2)
        print(f"Verified and applied {len(files)} new frontend files", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="action", required=True)
    for action in ("pack", "restore"):
        command = commands.add_parser(action)
        command.add_argument("--site", type=Path, required=True)
        command.add_argument("--archives", type=Path, required=True)
        if action == "restore":
            command.add_argument("--manifest-sha", required=True)
    patch_command = commands.add_parser("patch")
    patch_command.add_argument("--site", type=Path, required=True)
    patch_command.add_argument("--archive", type=Path, required=True)
    patch_command.add_argument("--patch-sha", required=True)
    args = parser.parse_args()
    if args.action == "pack":
        pack(args.site, args.archives)
    elif args.action == "restore":
        restore(args.archives, args.site, args.manifest_sha)
    else:
        patch(args.site, args.archive, args.patch_sha)
