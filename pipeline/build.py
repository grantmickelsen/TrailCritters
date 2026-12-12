import argparse
from collections import defaultdict
from datetime import datetime
import gzip
import hashlib
import json
from pathlib import Path
import shutil
import tempfile

import jsonschema
from pyproj import Transformer
import shapely
from .evidence import aggregate, RULES
from .geometry import lines, unproject, fold
from .sample import ROUTES, sample
from .tiles import archives
from .relief import CORNERS, dem_relief

web = Transformer.from_crs(3310,3857,always_xy=True).transform


def encode(data):
    return json.dumps(data, ensure_ascii=False,sort_keys=True,separators=(",",":"),allow_nan=False).encode()


def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f,"sha256").hexdigest()


def prepare(trails):
    for row in trails:
        g = row["geom"]
        anchor = max(lines(g),key=lambda l:l.length).interpolate(.5,normalized=True)
        geo = shapely.transform(g,unproject,interleaved=False)
        row.update(anchor=[round(v,7) for v in unproject(anchor.x,anchor.y)], bounds=list(geo.bounds),
                   length_m=round(g.length,1), web=shapely.transform(g,web,interleaved=False),
                   lines=[[[round(x,7),round(y,7)] for x,y in part.coords] for part in lines(geo)])


def chunks(items):
    if len(items)>1 and (len(items)>800 or len(gzip.compress(encode(items), compresslevel=2))>250*1024):
        middle = len(items)//2
        yield from chunks(items[:middle])
        yield from chunks(items[middle:])
    elif items:
        yield items


def emit(folder, trails, taxa, credits, meta, aliases):
    def put(name,data):
        (folder/name).write_bytes(encode(data))
        return name

    def pack(kind, items):
        index = {}
        for i,batch in enumerate(chunks(list(items.items()))):
            path = put(f"{kind}-{i}.json",dict(batch))
            index.update({key:path for key,_ in batch})
        return index

    meta["tiles"] = archives(folder,trails)
    meta["reliefBounds"] = CORNERS
    meta["aliases"] = put("aliases.json",aliases)
    trail_data, postings, search = {},defaultdict(list),[]
    for row in trails:
        trail = {k:row[k] for k in ("id","name","aliases","region","area","anchor","bounds","lines",
            "length_m","gain_m","difficulty","habitats","rich","visits","rows")}
        trail.update(sources=sorted(row["members"]),version=meta["release"])
        trail_data[trail["id"]] = trail
        basic = {k:trail[k] for k in ("id","name","area","anchor","bounds","region","rich")}
        search.append(dict(**basic,kind="trail",terms=sorted({fold(x) for x in [trail["name"],*trail["aliases"]]})))
        for pair in trail["rows"]:
            postings[pair["species_id"]].append(dict(**basic, **pair, lines=trail["lines"]))
    for taxon in taxa.values():
        names = [taxon["name"],taxon["scientific"],*taxon["aliases"]]
        search.append(dict(id=taxon["id"],name=taxon["name"],group=taxon["group"],kind="species",
                           terms=sorted({fold(x) for x in names}), areas=sorted({(int(p['bounds'][0]//1),int(p['bounds'][1]//1),int(p['bounds'][2]//1)+1,int(p['bounds'][3]//1)+1) for p in postings[taxon['id']]})))
    paths = {"trail":pack("trail",trail_data),"species":pack("species",taxa),"credits":pack("credits",credits)}
    paths["postings"] = {}
    for i,(sid,rows) in enumerate(sorted(postings.items())):
        paths["postings"][sid] = []
        for j,part in enumerate(chunks(sorted(rows,key=lambda r:r["anchor"]))):
            bounds = list(zip(*(r["bounds"] for r in part)))
            paths["postings"][sid].append(dict(path=put(f"post-{i}-{j}.json",part),
                bounds=[min(bounds[0]),min(bounds[1]),max(bounds[2]),max(bounds[3])]))
    paths["search"] = []
    for i,part in enumerate(chunks(sorted(search,key=lambda x:x["terms"][0]))):
        grams = sorted({term[j:j+3] for item in part for term in item["terms"] for j in range(len(term)-2)})
        paths["search"].append(dict(path=put(f"search-{i}.json",part),grams=grams))
    meta["manifest"] = put("index.json",paths)
    meta["overview"] = [dict(id=r["id"],name=r["name"],area=r["area"],anchor=r["anchor"],
                             rich=r["rich"],count=len(r["rows"])) for r in trails[:24]]
    meta["database"] = []
    for i,batch in enumerate(chunks([{k:v for k,v in t.items() if k not in ("rows","visits","rich")}
                                     for t in trail_data.values()])):
        meta["database"].append(put(f"geometry-{i}.json",batch))
    meta["hashes"] = {p.name:digest(p) for p in folder.iterdir()}
    meta["scoring"] = RULES
    put("meta.json",meta)
    validate(folder)


def validate(folder):
    schema = json.loads(Path("public/schemas/release.json").read_text(encoding="utf8"))
    meta = json.loads((folder/"meta.json").read_text(encoding="utf8"))
    jsonschema.validate(meta,schema)
    paths = json.loads((folder/meta["manifest"]).read_text(encoding="utf8"))
    if set(meta["hashes"]) != {p.name for p in folder.iterdir() if p.name != "meta.json"}:
        raise ValueError("Release contains unverified or missing assets")
    required = {meta["manifest"], meta["aliases"], "relief.webp", *meta["database"]}
    for kind in ("trail", "species", "credits"):
        required.update(paths[kind].values())
    required.update(tile["path"] for tile in meta["tiles"])
    required.update(piece["path"] for piece in paths["search"])
    for sid, shards in paths["postings"].items():
        if sid not in paths["species"]:
            raise ValueError("Unknown species in postings")
        required.update(piece["path"] for piece in shards)
    if not required.issubset(meta["hashes"]):
        raise ValueError("Unverified shard reference")
    if any((folder/t["path"]).stat().st_size > 4*1024**2 for t in meta["tiles"]):
        raise ValueError("Oversize map archive")
    for name, expected in meta["hashes"].items():
        if digest(folder/name) != expected:
            raise ValueError(name)
    for kind in ("trail","species"):
        validator = jsonschema.Draft202012Validator(schema["$defs"][kind])
        for name in set(paths[kind].values()):
            for item in json.loads((folder/name).read_text(encoding="utf8")).values():
                validator.validate(item)
                if paths[kind].get(item["id"])!=name or (kind=="trail" and item["version"]!=meta["release"]):
                    raise ValueError("Invalid shard identity or version")
                for row in item.get("rows",[]):
                    if row["species_id"] not in paths["species"] or not 1 <= row["k"] <= row["n"]:
                        raise ValueError("Invalid visit counts or species reference")
    if any(p.stat().st_size>24*1024**2 for p in folder.iterdir()) or len(meta["hashes"])>17900:
        raise ValueError("Static asset budget exceeded")


def build(output=Path("public/data"), source=None):
    output.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output) as tmp:
        folder = Path(tmp)/"release"
        folder.mkdir()
        if source:
            from .sources import inputs, mosaic_path
            trails,taxa,records,habitat,meta,aliases = inputs(source)
            dem_relief(mosaic_path(source.parent,"dem"),folder/"relief.webp")
        else:
            trails,taxa,records = sample()
            habitat = lambda point:"Tree cover"
            meta = dict(sample=True,cutoff="2026-12-01T00:00:00Z",
                        sources={"Wildlife":"Simulated sightings", "Trails":"OpenStreetMap and USGS National Digital Trails",
                                 "California snapshot":json.loads(ROUTES.read_bytes())["release"]},
                        dois=[],query=None,inputs={p.name:digest(p) for p in Path("pipeline").glob("*.py")})
            meta["inputs"][ROUTES.name] = digest(ROUTES)
            aliases = dict(trail={},species={},retired={})
            shutil.copy("public/art/relief.webp",folder/"relief.webp")
        prepare(trails)
        meta.update(schema=1, ebird="2025 release excluded. No reported point uncertainty in the event, occurrence or protocol tables.")
        meta["release"] = ("sample-" if meta["sample"] else "ca-")+meta["cutoff"][:7]+"-"+hashlib.sha256(
            encode([meta,RULES,digest(folder/"relief.webp"),{p.name:digest(p) for p in Path("pipeline").glob("*.py")}])).hexdigest()[:12]
        statewide = [] if source else None
        coverage, exclusions, credits = aggregate(trails,taxa,records,datetime.fromisoformat(meta["cutoff"]),habitat,statewide)
        if statewide is not None:
            meta["statewideRankings"] = "statewide-rankings.json"
            (folder/meta["statewideRankings"]).write_bytes(encode(statewide))
        meta.update(coverage=coverage,exclusions=exclusions)
        emit(folder,trails,taxa,credits,meta,aliases)
        release = output/meta["release"]
        if release.exists():
            validate(release)
            assert digest(folder/"meta.json") == digest(release/"meta.json"), "Non-reproducible release"
        else:
            folder.rename(release)
        manifest = Path(tmp)/"current.json"
        manifest.write_bytes(encode({"release":meta["release"]}))
        manifest.replace(output/"current.json")
        print(meta["release"],coverage,exclusions,len(meta["hashes"]),"files")
        return release


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--source",type=Path)
    parser.add_argument("--out",type=Path,default=Path("public/data"))
    args = parser.parse_args()
    build(args.out,args.source)
