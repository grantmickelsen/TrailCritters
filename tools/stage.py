"""Fail closed on incomplete or over-budget Pages artifacts, before any upload."""
import argparse
import gzip
import json
from pathlib import Path
import sys
from urllib.parse import urljoin

import requests

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from pipeline.build import MAX_SITE_FILES, validate
from pipeline.thumbnails import PHOTO_NAME


def search_bucket(term):
    """Match src/search-bucket.ts: a 32-bit string hash over UTF-16 code units, kept to 64 buckets."""
    value=0
    data=term.encode("utf-16-le")
    for i in range(0,len(data),2):
        value=(value*31+int.from_bytes(data[i:i+2],"little")) & 0xFFFFFFFF
    return value & 63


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
    if count>MAX_SITE_FILES or largest.stat().st_size>24*1024**2:
        raise ValueError("Pages asset budget exceeded")
    data=root/"data"
    pointer=json.loads((data/"current.json").read_bytes())
    release=pointer["release"]
    folder=data/release
    validate(folder)
    meta=json.loads((folder/"meta.json").read_bytes())
    if meta["sample"] or meta.get("baseline") or meta.get("localReview") or not meta["dois"] or not meta["coverage"]["species"]:
        raise ValueError("A complete statewide release is required for publication")
    if any(p.name not in {"current.json",release} for p in data.iterdir()):
        raise ValueError("Stage only the current production release")
    manifest = json.loads((folder/meta["manifest"]).read_bytes())
    place_assets = [root/"place-trails-v1"/name for name in ("places.bin", release+".bin")]
    place_keys, place_index = (json.loads(gzip.decompress(asset.read_bytes())) for asset in place_assets)
    if (not place_keys or set(place_keys) != place_index["places"].keys() or not place_index["trails"]
            or any(trail["id"] not in manifest["trail"] for trail in place_index["trails"])):
        raise ValueError("Incomplete place search index")
    names=pointer.get("speciesNames")
    fixes={}
    if names:
        # Corrected species names (src/species-names.ts) ride beside the hash-checked release.
        if names != "/species-names-v1/" + release:
            raise ValueError("Invalid species name location")
        name_dir=root/"species-names-v1"/release
        for i in range(64):
            for sid,fix in json.loads((name_dir/f"{i}.json").read_bytes()).items():
                if (search_bucket(sid) != i or sid not in manifest["species"] or not fix.get("name")
                        or not fix.get("scientific") or not isinstance(fix.get("aliases"), list)):
                    raise ValueError("Invalid species name correction " + sid)
                fixes[sid]=fix
        if not fixes:
            raise ValueError("Species name corrections are empty")
        copies={p.name for p in name_dir.iterdir()} - {f"{i}.json" for i in range(64)}
        if not copies <= {entry["path"] for entry in manifest["search"]}:
            raise ValueError("Unexpected file among species name corrections")
        listed={item["id"]: item["name"] for name in copies
                for item in json.loads((name_dir/name).read_bytes()) if item["kind"] == "species"}
        if any(listed.get(sid) != fix["name"] for sid,fix in fixes.items()):
            raise ValueError("Search does not carry every corrected species name")
    lookup=pointer.get("searchLookup")
    if lookup:
        if lookup != "/search-v1/" + release:
            raise ValueError("Invalid search index location")
        parts=root/"search-v1"/release
        if {p.name for p in parts.iterdir()} != {f"{i}.json" for i in range(64)}:
            raise ValueError("Incomplete search index")
        referenced={path for i in range(64) for paths in json.loads((parts/f"{i}.json").read_bytes()).values()
                    for path in paths}
        if not all((root/path.lstrip("/") if path.startswith("/") else folder/path).is_file() for path in referenced):
            raise ValueError("Search index names a missing file")
        if fixes and not any(path.startswith(names + "/") for path in referenced):
            raise ValueError("Search index ignores the corrected species names")
    guides=pointer.get("trailGuides")
    if guides:
        if guides != "/trail-guides-v1/" + release:
            raise ValueError("Invalid trail guide location")
        guide_dir=root/"trail-guides-v1"/release
        indexes=[guide_dir/f"index-{i}.json" for i in range(64)]
        locations={tid: number for part in indexes for tid,number in json.loads(part.read_bytes()).items()}
        if locations.keys() != manifest["trail"].keys() or not all(type(n) is int and n >= 0 for n in locations.values()):
            raise ValueError("Incomplete trail guide lookup")
        if {p.name for p in guide_dir.iterdir()} != ({p.name for p in indexes}
                | {f"guides-{n}.bin" for n in locations.values()}):
            raise ValueError("Incomplete trail guide bundles")
    shown=pointer.get("featured")
    if shown is not None and (len(shown) < 3 or any(t["id"] not in manifest["trail"] for t in shown)):
        raise ValueError("Featured trails must name at least three trails in the release")
    sightings=pointer.get("featuredSightings")
    if manifest.get("sections") and not sightings:
        # The home page leads with this card; a release with sections must carry it.
        raise ValueError("Release has trail sections but the pointer has no featuredSightings")
    shards={}
    for pick in sightings or []:
        trail,species=pick["trailId"],pick["speciesId"]
        shard=manifest.get("sections", {}).get(trail)
        if not shard or species not in manifest["species"] or trail not in manifest["trail"]:
            raise ValueError("Missing featured sighting trail or species")
        if not pick.get("trailName") or not pick.get("speciesName"):
            raise ValueError("Featured sighting needs trail and species names for its label")
        if species in fixes and pick["speciesName"] != fixes[species]["name"]:
            raise ValueError("Featured sighting uses an uncorrected species name")
        if shard not in shards:
            shards[shard]=json.loads((folder/shard).read_bytes())
        stretches=[section for section in shards[shard][trail] if species in section["reports"]]
        if len(stretches)<2 or [s["visits"] for s in pick["sections"]] != [s["reports"][species][0] for s in stretches]:
            raise ValueError("Featured sighting must match two or more of the trail's reporting sections")
        if len(pick["map"]["sections"]) != len(stretches) or len(pick["months"]) != 12:
            raise ValueError("Featured sighting map or seasonal profile is incomplete")
        photo=pick.get("photo")
        if photo and not (root/photo.lstrip("/")).is_file():
            raise ValueError("Featured sighting photo is missing")
    fragments=pointer.get("trailFragments")
    if fragments:
        if fragments != "/trail-fragments-v1/" + release:
            raise ValueError("Invalid trail fragment location")
        fragment_dir=root/"trail-fragments-v1"/release
        if {p.name for p in fragment_dir.iterdir()} != {f"{i}.json" for i in range(64)}:
            raise ValueError("Incomplete trail fragment index")
        for i in range(64):
            for piece,parent in json.loads((fragment_dir/f"{i}.json").read_bytes()).items():
                if (search_bucket(piece) != i or piece not in manifest["trail"] or parent not in manifest["trail"]
                        or piece == parent):
                    raise ValueError("Invalid trail fragment entry " + piece)
    if not preview:
        return
    def get(path,headers=None):
        response=requests.get(urljoin(preview,path),headers=headers,timeout=45)
        response.raise_for_status()
        return response
    if get("/data/current.json").json()!=pointer:
        raise ValueError("Unexpected release at preview")
    for asset in place_assets:
        if get("/"+asset.relative_to(root).as_posix()).content != asset.read_bytes():
            raise ValueError("Preview place search index mismatch")
    if lookup and get(lookup+"/0.json").content!=(parts/"0.json").read_bytes():
        raise ValueError("Preview search index mismatch")
    if fragments and get(fragments+"/0.json").content!=(fragment_dir/"0.json").read_bytes():
        raise ValueError("Preview trail fragment index mismatch")
    if guides:
        for name in ("index-0.json", "guides-0.bin"):
            if get(guides+"/"+name).content!=(guide_dir/name).read_bytes():
                raise ValueError("Preview trail guide mismatch")
    if get("/").content!=(root/"index.html").read_bytes():
        raise ValueError("Preview shell mismatch")
    thumbnail = next((name for name in meta["hashes"] if PHOTO_NAME.fullmatch(name)), None)
    if thumbnail:
        photo = get(f"/data/{release}/{thumbnail}")
        if "image/webp" not in photo.headers.get("Content-Type", "") or photo.content != (folder/thumbnail).read_bytes():
            raise ValueError("Preview wildlife thumbnail mismatch")
    for kind in ("sections", "nearby"):
        shard = next(iter(manifest.get(kind, {}).values()), None)
        if shard and get(f"/data/{release}/{shard}").content != (folder/shard).read_bytes():
            raise ValueError(f"Preview {kind} shard mismatch")
    posting = next((p for shards in manifest["postings"].values() for p in shards if "range" in p), None)
    if posting:
        offset, length = posting["range"]
        path = posting["path"]
        with (folder/path).open("rb") as stream:
            stream.seek(offset)
            expected = stream.read(length)
        result = get(f"/data/{release}/{path}", {"Range": f"bytes={offset}-{offset + length - 1}"})
        actual = result.content if result.status_code == 206 else result.content[offset:offset + length]
        if actual != expected:
            raise ValueError("Preview posting byte range failed")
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
