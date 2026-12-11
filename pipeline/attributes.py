"""Refresh derived trail fields without re-encoding an unchanged line network."""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import tempfile

import shapely
from shapely.geometry import MultiLineString

from .build import digest, encode, validate
from .geometry import longest_overlap, project
from .parks import extract
from .rasters import fetch
from .sources import polygons
from .terrain import terrain


def read_rows(folder, index):
    for filename in sorted(set(index["trail"].values())):
        entries = json.loads((folder/filename).read_bytes())
        for trail in entries.values():
            # Use the published un-generalized outline, never the simplified map tiles.
            geom = shapely.transform(MultiLineString(trail["lines"]), project, interleaved=False)
            yield {"geom":geom, "id":trail["id"], "area":trail["area"],
                   "habitats":[], "difficulty":None, "gain_m":None}


def refresh(root, data, allow_partial, acquire):
    pointer = data/"baseline.json"
    current = json.loads(pointer.read_bytes())["release"]
    old = data/current
    validate(old)
    meta = json.loads((old/"meta.json").read_bytes())
    if not meta.get("baseline"):
        raise ValueError("This command is for geometry-only previews")
    index = json.loads((old/meta["manifest"]).read_bytes())
    rows = list(read_rows(old,index))
    park_file = root/"parks.gpkg"
    if not park_file.exists():
        pbf = next(root.glob("*.osm.pbf"))
        if meta["inputs"].get(pbf.name)!=digest(pbf):
            raise ValueError("Park outlines must use the same OSM snapshot")
        extract(pbf,park_file)
    parks = polygons(park_file,"name")
    for row in rows:
        row["area"] = longest_overlap(row["geom"],parks,row["area"])
    print("Park overlay complete",flush=True)
    raster_root = root/"rasters"
    if acquire:
        fetch(rows,raster_root)
    pins = terrain(rows,raster_root,allow_partial)
    for row in rows:
        row.pop("geom")
    fields = {row["id"]:row for row in rows}
    meta["inputs"]["parks.gpkg"] = digest(park_file)
    previous_tiles = {key for key in meta["inputs"] if key.endswith(".tif")}
    if not previous_tiles.issubset(pins):
        raise ValueError("Refusing to discard previously verified terrain")
    meta["inputs"].update(pins)
    meta["sources"].update({"Parks":"OpenStreetMap park boundaries",
                            "WorldCover":"ESA WorldCover 2021 v200",
                            "Elevation":"USGS 3DEP 1 arc-second"})
    meta["coverage"].update({"withElevation":sum(r["gain_m"] is not None for r in rows),
                             "withHabitats":sum(bool(r["habitats"]) for r in rows),
                             "rasterTiles":len(pins)})
    meta["ebird"]="Trail preview. Wildlife records are pending. The 2025 eBird release lacks point uncertainty."
    identity = hashlib.sha256(encode([meta["inputs"],fields,meta["cutoff"]])).hexdigest()[:12]
    name = "terrain-"+identity
    if name==current:
        print("Current",current)
        return
    meta["release"]=name
    for item in meta["overview"]:
        item["area"]=fields[item["id"]]["area"]
    with tempfile.TemporaryDirectory(dir=data.parent.parent) as temporary:
        folder=Path(temporary)/name
        folder.mkdir()
        for file in sorted(old.iterdir()):
            target = folder/file.name
            if file.name=="meta.json":
                continue
            if file.name.startswith(("trail-","geometry-","search-")):
                obj=json.loads(file.read_bytes())
                for item in (obj.values() if isinstance(obj,dict) else obj):
                    if file.name.startswith("search-"):
                        item["area"]=fields[item["id"]]["area"]
                    else:
                        item.update(fields[item["id"]],version=name)
                target.write_bytes(encode(obj))
            else:
                shutil.copyfile(file,target)
            meta["hashes"][file.name]=digest(target)
        (folder/"meta.json").write_bytes(encode(meta))
        validate(folder)
        dest=data/name
        if not dest.exists():
            folder.rename(dest)
        else:
            validate(dest)
            if digest(dest/"meta.json")!=digest(folder/"meta.json"):
                raise ValueError("Release ID collision")
        temp=Path(temporary)/"baseline.json"
        temp.write_bytes(encode(dict(release=name)))
        temp.replace(pointer)
        print(name,meta["coverage"],flush=True)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--preview", action="store_true", help="Also refresh an existing private dist preview.")
    parser.add_argument("--input",type=Path,default=Path(".inputs"))
    parser.add_argument("--data",type=Path,default=Path("public/data"))
    parser.add_argument("--partial",action="store_true",help="Use the locally verified subset for a private preview.")
    parser.add_argument("--fetch",action="store_true",help="Complete the raster snapshot before sampling.")
    args=parser.parse_args()
    refresh(args.input,args.data,args.partial,args.fetch)
    if args.preview:
        out = Path("dist/data")
        pointer = out / "baseline.json"
        if not pointer.is_file():
            raise ValueError("Build the local California preview first")
        name = json.loads((args.data/"baseline.json").read_bytes())["release"]
        target = out/name
        with tempfile.TemporaryDirectory(dir=out.parent.parent) as temporary:
            pending = Path(temporary)/name
            if not target.exists():
                shutil.copytree(args.data/name,pending)
                validate(pending)
                pending.rename(target)
            else:
                validate(target)
            new = Path(temporary)/"baseline.json"
            new.write_bytes(encode(dict(release=name)))
            new.replace(pointer)
        print("Preview refreshed",name,flush=True)
