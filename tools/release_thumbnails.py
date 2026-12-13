"""Bundle acquired photos and add them to an existing immutable wildlife release."""
import argparse
from hashlib import sha256
import json
from os import link
from pathlib import Path
import shutil
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from pipeline.build import digest, encode, validate
from pipeline.thumbnails import INPUT, PHOTO_NAME, attach


def bundle(media, destination):
    manifest = json.loads((media / "photos.json").read_bytes())
    if not manifest:
        raise ValueError("There are no downloaded thumbnails to bundle")
    temp = destination.with_suffix(".part")
    with ZipFile(temp, "w") as archive:
        archive.writestr(ZipInfo("photos.json"), encode(manifest), compress_type=ZIP_DEFLATED)
        for sid in sorted(manifest):
            name = f"photo-{sid}.webp"
            if not PHOTO_NAME.fullmatch(name):
                raise ValueError("Invalid photo key")
            data = (media / "files" / name).read_bytes()
            if sha256(data).hexdigest() != manifest[sid]["hash"]:
                raise ValueError(f"Photo checksum mismatch for {sid}")
            archive.writestr(ZipInfo(name), data)
    temp.replace(destination)


def preserve(source, dest):
    try:
        link(source, dest)
    except OSError:
        shutil.copyfile(source, dest)
    return dest


def release(data, terrain, photos, out_data, out_terrain):
    original = json.loads((data / "current.json").read_bytes())["release"]
    base = data / original
    meta = json.loads((base / "meta.json").read_bytes())
    if meta["sample"] or meta.get("localReview") or meta.get("baseline") or INPUT in meta["inputs"]:
        raise ValueError("Start from a statewide release without a thumbnail bundle")
    paths = json.loads((base / meta["manifest"]).read_bytes())
    archive_hash = digest(photos)
    stamp = sha256(encode([digest(base / "meta.json"), archive_hash, digest(Path(__file__))])).hexdigest()[:12]
    name = original + "-m" + stamp
    meta["release"] = name
    meta["inputs"][INPUT] = archive_hash
    meta["sources"]["Wildlife thumbnails"] = "iNaturalist photo rights from the pinned GBIF multimedia export"

    out_data.mkdir(parents=True, exist_ok=True)
    out_terrain.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=out_data) as data_tmp, TemporaryDirectory(dir=out_terrain) as terrain_tmp:
        folder = Path(data_tmp) / name
        folder.mkdir()
        species = {file: json.loads((base / file).read_bytes()) for file in set(paths["species"].values())}
        taxa = {sid: taxon for shard in species.values() for sid, taxon in shard.items()}
        attached = attach(photos, folder, name, taxa)
        if not attached:
            raise ValueError("No photos match the catalog")
        for file, shard in species.items():
            (folder / file).write_bytes(encode(shard))
        for file in set(paths["trail"].values()):
            shard = json.loads((base / file).read_bytes())
            for row in shard.values():
                row["version"] = name
            (folder / file).write_bytes(encode(shard))
        for part in paths["search"]:
            file = part["path"]
            shard = json.loads((base / file).read_bytes())
            for item in shard:
                if item["kind"] == "species" and item["id"] in attached:
                    item["thumbnail"] = attached[item["id"]]
            (folder / file).write_bytes(encode(shard))
        checksums = meta["hashes"].copy()
        for file in folder.iterdir():
            checksums[file.name] = digest(file)
        for file in set(meta["hashes"]) - {file.name for file in folder.iterdir()}:
            preserve(base / file, folder / file)
        meta["hashes"] = checksums
        (folder / "meta.json").write_bytes(encode(meta))
        validate(folder)
        if (out_data / name).exists():
            if (out_data / name / "meta.json").read_bytes() != (folder / "meta.json").read_bytes():
                raise ValueError("Non-reproducible thumbnail release")
            validate(out_data / name)
        else:
            folder.rename(out_data / name)
        if not (out_terrain / name).exists():
            shutil.copytree(terrain / original, Path(terrain_tmp) / name, copy_function=preserve)
            (Path(terrain_tmp) / name).rename(out_terrain / name)
        pointer = Path(data_tmp) / "current.json"
        pointer.write_bytes(encode({"release": name}))
        pointer.replace(out_data / "current.json")
    print(f"{name}: {len(attached):,} thumbnails", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--media", type=Path, required=True, help="Acquired thumbnail work directory")
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--terrain", type=Path, required=True)
    parser.add_argument("--out-data", type=Path, required=True)
    parser.add_argument("--out-terrain", type=Path, required=True)
    args = parser.parse_args()
    pinned = args.media / INPUT
    bundle(args.media, pinned)
    release(args.data, args.terrain, pinned, args.out_data, args.out_terrain)
