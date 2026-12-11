"""Build a geometry-only, explicitly incomplete California release for local QA."""
import argparse
import json
from pathlib import Path
import shutil
import tempfile

from .build import digest, emit, encode, prepare
from .geometry import reconcile
from .sources import assemble, enrich


def baseline(source, output, cutoff, rows=None):
    if rows is None:
        rows = assemble(source)
        enrich(rows,source,False)
    from .geometry import fold
    rows = [r for r in rows if fold(r["name"]) not in {"unnamed","unnamed trail","unknown","no name"}]
    featured = ["Mist Trail","Fern Canyon Trail","Hidden Valley Nature Trail","Bear Valley Trail","Lassen Peak Trail",
                "Congress Trail","Mount Tallac Trail","Eaton Canyon Trail","Torrey Pines Beach Trail",
                "Castle Rock Trail","Tomales Point Trail","Golden Canyon Trail","McWay Falls Trail"]
    rows.sort(key=lambda t:(featured.index(t["name"]) if t["name"] in featured else len(featured),-t["geom"].length))
    picks = {}
    for row in rows:
        picks.setdefault(row["name"],row["id"])
    rows.sort(key=lambda t:t["id"]!=picks[t["name"]])
    versions = reconcile(rows,{})
    print(f"Preparing {len(rows)} trails",flush=True)
    prepare(rows)
    for row in rows:
        row.update(rows=[],visits=0,rich=False)
    paths = [source/name for name in ("state.zip","county.zip","usgs.zip","epa.zip")]
    paths.append(next(source.glob("*.osm.pbf")))
    meta = dict(schema=1,sample=False,baseline=True,cutoff=cutoff,query=None,dois=[],
                sources={"USGS":"National Digital Trails","EPA":"Level III (2024)",
                         "Census":"2024 boundaries","Geofabrik":paths[-1].name},
                ebird="Geometry preview only. Wildlife and elevation have not been joined.",
                inputs={p.name:digest(p) for p in paths},
                coverage={"trails":len(rows),"species":0},exclusions={})
    import hashlib
    meta["release"] = "geometry-"+hashlib.sha256(encode([meta,{p.name:digest(p) for p in Path("pipeline").glob("*.py")}])).hexdigest()[:12]
    output.mkdir(exist_ok=True,parents=True)
    with tempfile.TemporaryDirectory(dir=output) as stage:
        temp = Path(stage)/"data"
        temp.mkdir()
        shutil.copy("public/art/relief.webp",temp/"relief.webp")
        emit(temp,rows,{},{},meta,dict(trail=versions["redirects"],species={},retired={}))
        release = output/meta["release"]
        if not release.exists():
            temp.rename(release)
        elif digest(temp/"meta.json")!=digest(release/"meta.json"):
            raise ValueError("Geometry release mismatch")
        pointer = Path(stage)/"baseline.json"
        pointer.write_bytes(encode({"release":meta["release"]}))
        pointer.replace(output/"baseline.json")
        print(meta["release"],len(meta["hashes"]),"assets",flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--input",type=Path,default=Path(".inputs"))
    parser.add_argument("--out",type=Path,default=Path("public/data"))
    parser.add_argument("--cutoff",required=True)
    args = parser.parse_args()
    baseline(args.input,args.out,args.cutoff)
