"""Fail closed on incomplete or over-budget Pages artifacts, before any upload."""
import argparse
import json
from pathlib import Path
import sys
from urllib.parse import urljoin

import requests

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from pipeline.build import validate


def check(root,preview=None):
    files=[p for p in root.rglob("*") if p.is_file()]
    for path in files:
        relative = path.relative_to(root)
        if (any(part.startswith(".") for part in relative.parts)
                or path.suffix.lower() in {".parquet",".zip",".csv",".tsv",".pbf",".gpkg",".sqlite",".pem",".key"}
                or path.name.lower() in {"_worker.js","registry.json","snapshot.json","taxa.json"}
                or relative.parts[0] == "functions"):
            raise ValueError("Private build input or executable hosting asset in staging: " + str(relative))
    largest=max(files,key=lambda p:p.stat().st_size)
    count=len(files)
    print("Deploy assets",count,"total",sum(f.stat().st_size for f in files),
          "largest",largest,largest.stat().st_size)
    if count>18000 or largest.stat().st_size>24*1024**2:
        raise ValueError("Pages asset budget exceeded")
    data=root/"data"
    pointer=json.loads((data/"current.json").read_bytes())
    release=pointer["release"]
    folder=data/release
    validate(folder)
    meta=json.loads((folder/"meta.json").read_bytes())
    if meta["sample"] or meta.get("baseline") or not meta["dois"] or not meta["coverage"]["species"]:
        raise ValueError("A complete statewide release is required for publication")
    if any(p.name not in {"current.json",release} for p in data.iterdir()):
        raise ValueError("Stage only the current production release")
    lookup=pointer.get("searchLookup")
    if lookup:
        if lookup != "/search-v1/" + release:
            raise ValueError("Invalid search index location")
        parts=root/"search-v1"/release
        if {p.name for p in parts.iterdir()} != {f"{i}.json" for i in range(64)}:
            raise ValueError("Incomplete search index")
    if not preview:
        return
    def get(path,headers=None):
        response=requests.get(urljoin(preview,path),headers=headers,timeout=45)
        response.raise_for_status()
        return response
    if get("/data/current.json").json()!=pointer:
        raise ValueError("Unexpected release at preview")
    if lookup and get(lookup+"/0.json").content!=(parts/"0.json").read_bytes():
        raise ValueError("Preview search index mismatch")
    if get("/").content!=(root/"index.html").read_bytes():
        raise ValueError("Preview shell mismatch")
    for tile in meta["tiles"]:
        path=folder/tile["path"]
        if path.stat().st_size>4*1024**2:
            raise ValueError("Oversize trail archive")
        response=get("/data/"+release+"/"+tile["path"],{"Range":"bytes=0-126"})
        expected=path.read_bytes()
        if response.status_code==206 and response.content==expected[:127]:
            continue
        if response.status_code!=200 or response.content!=expected:
            raise ValueError("Archive byte range failed")
        print("Server uses bounded full-archive fallback",path.name)


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--dir",type=Path,default=Path("dist"))
    parser.add_argument("--preview")
    args=parser.parse_args()
    check(args.dir,args.preview)
