"""Fail closed on incomplete or over-budget Pages artifacts, before any upload."""
import argparse
from collections import Counter
import gzip
import json
from pathlib import Path
import re
import sys
from urllib.parse import urljoin

import requests

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from pipeline.build import MAX_SITE_FILES, validate
from pipeline.thumbnails import FIELDS, PHOTO_BYTES, PHOTO_NAME, valid_media

# Match tools/release-index.ts and src/release-index.ts.
MANIFEST_BUCKETS=16
CLIENT_META=re.compile(r"/client-meta-v1/[a-z0-9-]+/[0-9a-f]{12}/meta\.json")
MANIFEST_PARTS=re.compile(r"/manifest-v1/[a-z0-9-]+/[0-9a-f]{12}")
DISCOVER=re.compile(r"/discover-v1/[a-z0-9-]+/[0-9a-f]{12}")
TOPO=re.compile(r"/topo-v1/[0-9a-f]{12}")
SPECIES_PHOTOS=re.compile(r"/species-photos-v1/[0-9a-f]{12}")
SEARCH_INDEX=re.compile(r"/search-v3/[a-z0-9-]+/[0-9a-f]{12}/index\.json")


def search_bucket(term):
    """Match src/search-bucket.ts: a 32-bit string hash over UTF-16 code units, kept to 64 buckets."""
    value=0
    data=term.encode("utf-16-le")
    for i in range(0,len(data),2):
        value=(value*31+int.from_bytes(data[i:i+2],"little")) & 0xFFFFFFFF
    return value & 63


def check_discover(root,path,release,manifest):
    """The home map's day hikes (tools/discover.ts): every hike and animal belongs to the release."""
    if not DISCOVER.fullmatch(path) or not path.startswith(f"/discover-v1/{release}/"):
        raise ValueError("Invalid discovery map location")
    folder=root/path.lstrip("/")
    if [p.name for p in folder.parent.iterdir()] != [folder.name] or [p.name for p in folder.parent.parent.iterdir()] != [release]:
        raise ValueError("Stage only the current discovery map")
    index=json.loads((folder/"index.json").read_bytes())
    if {p.name for p in folder.iterdir()} != {"index.json"} | {f"cell-{cell}.json" for cell in index["cells"]}:
        raise ValueError("Incomplete discovery map")
    species=index["species"]
    if any(row[0] not in manifest["species"] or row[4] and not (root/row[4].lstrip("/")).is_file() for row in species):
        raise ValueError("Discovery map species or photo is not in the release")
    hikes={}
    for cell in index["cells"]:
        for row in json.loads((folder/f"cell-{cell}.json").read_bytes()):
            hikes[row[0]]=row
            animals=row[9]
            if (row[0] not in manifest["trail"] or not animals or len(animals) % 3
                    or any(not 0 <= at < len(species) for at in animals[::3])):
                raise ValueError("Invalid discovery map hike " + row[0])
    if not index["top"] or any(hikes.get(row[0]) != row for row in index["top"]):
        raise ValueError("Discovery map statewide hikes do not match its cells")


def check_topo(root,path):
    """The topographic base (tools/topo.py): whole, in tile order, and small enough for the /r/ function."""
    if not TOPO.fullmatch(path) or [p.name for p in (root/"topo-v1").iterdir()] != [path.rsplit("/",1)[1]]:
        raise ValueError("Invalid terrain location")
    folder=root/path.lstrip("/")
    topo=json.loads((folder/"topo.json").read_bytes())
    archives=[*topo["dem"]["archives"], *topo["contours"]["archives"]]
    if ({p.name for p in folder.iterdir()} != {"topo.json","version.txt","flat.webp"} | {name for name,_,_ in archives}
            or (folder/"version.txt").read_text().strip() != folder.name):
        raise ValueError("Incomplete terrain archives")
    for part in ("dem","contours"):
        last=-1
        for name,first,end in topo[part]["archives"]:
            if not last < first <= end:
                raise ValueError("Terrain archives are out of order")
            last=end
            if (folder/name).stat().st_size>4*1024**2:
                raise ValueError("Oversize terrain archive")
    return [folder/topo[part]["archives"][0][0] for part in ("dem","contours")]


def check_photos(folder,manifest):
    """The reviewed photos written by tools/species-photos.ts; returns the species that have one."""
    credits={}
    for i in range(64):
        for sid,photo in json.loads((folder/f"{i}.json").read_bytes()).items():
            if search_bucket(sid) != i or sid not in manifest["species"] or set(photo) != FIELDS or not valid_media(photo):
                raise ValueError("Invalid species photo credit " + sid)
            credits[sid]=photo
    if not credits or ({p.name for p in folder.iterdir()}
                       != {f"{i}.json" for i in range(64)} | {f"photo-{sid}.webp" for sid in credits}):
        raise ValueError("Species photos and their credits do not match")
    if any((folder/f"photo-{sid}.webp").stat().st_size > PHOTO_BYTES for sid in credits):
        raise ValueError("Oversize species photo")
    return set(credits)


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
    photo_path=pointer.get("speciesPhotos")
    if photo_path is not None and not SPECIES_PHOTOS.fullmatch(photo_path):
        raise ValueError("Misplaced species photos")
    validate(folder,photos_replaced=bool(photo_path))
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
    pictured=check_photos(root/photo_path.lstrip("/"),manifest) if photo_path else None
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
                        or not fix.get("scientific") or not isinstance(fix.get("aliases"), list)
                        or fix.get("group", "Mushrooms") != "Mushrooms"):
                    raise ValueError("Invalid species name correction " + sid)
                fixes[sid]=fix
        if not fixes:
            raise ValueError("Species name corrections are empty")
        if {p.name for p in name_dir.iterdir()} != {f"{i}.json" for i in range(64)}:
            raise ValueError("Unexpected file among species name corrections")
    # Small lookups beside the release (tools/release-index.ts), all content-addressed.
    client_meta=pointer.get("clientMeta")
    if not client_meta or not CLIENT_META.fullmatch(client_meta) or not client_meta.startswith(f"/client-meta-v1/{release}/"):
        raise ValueError("Missing or misplaced client metadata")
    if json.loads((root/client_meta.lstrip("/")).read_bytes()) != {k: v for k,v in meta.items() if k != "hashes"}:
        raise ValueError("Client metadata does not match the release")
    parts_dir=pointer.get("manifestParts")
    kinds=pointer.get("manifestKinds")
    expected_kinds=sorted(k for k,v in manifest.items() if k != "search" and isinstance(v, dict))
    if (not parts_dir or not MANIFEST_PARTS.fullmatch(parts_dir) or not parts_dir.startswith(f"/manifest-v1/{release}/")
            or kinds != expected_kinds):
        raise ValueError("Missing or misplaced manifest parts")
    parts=root/parts_dir.lstrip("/")
    if {p.name for p in parts.iterdir()} != {f"{kind}-{i}.json" for kind in kinds for i in range(MANIFEST_BUCKETS)}:
        raise ValueError("Incomplete manifest parts")
    for kind in kinds:
        merged={}
        for i in range(MANIFEST_BUCKETS):
            bucket=json.loads((parts/f"{kind}-{i}.json").read_bytes())
            if any(search_bucket(key) % MANIFEST_BUCKETS != i for key in bucket):
                raise ValueError(f"Manifest {kind} entry in the wrong bucket")
            merged.update(bucket)
        if merged != manifest[kind]:
            raise ValueError(f"Manifest parts for {kind} do not match the release")
    search_path=pointer.get("searchIndex")
    if not search_path or not SEARCH_INDEX.fullmatch(search_path) or not search_path.startswith(f"/search-v3/{release}/"):
        raise ValueError("Missing or misplaced search index")
    search_file=root/search_path.lstrip("/")
    search=json.loads(search_file.read_bytes())
    if (len(search["trails"]) < len(manifest["trail"]) // 2
            or any(row[0] not in manifest["trail"] or not 0 <= row[2] < len(search["areas"]) for row in search["trails"])):
        raise ValueError("Search index trails do not match the release")
    species_names={row[0]: row[1] for row in search["species"]}
    species_groups={row[0]: row[2] for row in search["species"]}
    if species_names.keys() != manifest["species"].keys():
        raise ValueError("Search index species do not match the release")
    if any(species_names[sid] != fix["name"] for sid,fix in fixes.items() if sid in species_names):
        raise ValueError("Search does not carry every corrected species name")
    if any(species_groups[sid] != fix["group"] for sid,fix in fixes.items() if "group" in fix):
        raise ValueError("Search does not list every mushroom as one")
    if pictured is not None and any(row[3] != (f"photo-{row[0]}.webp" if row[0] in pictured else "")
                                    for row in search["species"]):
        raise ValueError("Search thumbnails do not match the species photos")
    def search_rows(index):
        return Counter(
            [json.dumps([*row[:2], index["areas"][row[2]], *row[3:]]) for row in index["trails"]]
            + [json.dumps(row) for row in index["species"]]
        )
    search_parts=list(search_file.parent.glob("part-*.json"))
    merged_rows=Counter()
    for part in search_parts:
        merged_rows.update(search_rows(json.loads(part.read_bytes())))
    if merged_rows != search_rows(search):
        raise ValueError("Search parts do not match the full index")
    for i in range(64):
        lookup=json.loads((search_file.parent/f"lookup-{i}.json").read_bytes())
        if any(search_bucket(key) != i or not all(type(p) is int and 0 <= p < len(search_parts) for p in positions)
               for key,positions in lookup.items()):
            raise ValueError("Invalid search part lookup")
    guides=pointer.get("trailGuides")
    if guides:
        if guides != "/trail-guides-v2/" + release:
            raise ValueError("Invalid trail guide location")
        guide_dir=root/guides.lstrip("/")
        indexes=[guide_dir/f"index-{i}.json" for i in range(64)]
        locations={tid: number for part in indexes for tid,number in json.loads(part.read_bytes()).items()}
        if locations.keys() != manifest["trail"].keys() or not all(type(n) is int and n >= 0 for n in locations.values()):
            raise ValueError("Incomplete trail guide lookup")
        guide_files={p.name for p in guide_dir.iterdir() if not re.fullmatch(r"nearby--?\d+,-?\d+\.bin",p.name)}
        if guide_files != ({p.name for p in indexes}
                | {f"guides-{n}.bin" for n in locations.values()}):
            raise ValueError("Incomplete trail guide bundles")
        for n,total in Counter(locations.values()).items():
            if total > 1 and (guide_dir/f"guides-{n}.bin").stat().st_size > 128*1024:
                raise ValueError("A bundle with several trail guides exceeds the transfer target")
    shown=pointer.get("featured")
    if shown is not None and (len(shown) < 3 or any(t["id"] not in manifest["trail"] for t in shown)):
        raise ValueError("Featured trails must name at least three trails in the release")
    if any(trail not in manifest["trail"] for trail in pointer.get("pinCritters") or {}):
        raise ValueError("Map pin animals name a trail outside the release")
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
    discover=pointer.get("discover")
    if discover:
        check_discover(root,discover,release,manifest)
    topo=pointer.get("topo")
    topo_archives=check_topo(root,topo) if topo else []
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
    search_dir=search_path.rsplit("/",1)[0]
    for path in (client_meta, search_path, search_dir + "/lookup-0.json", search_dir + "/part-0.json", parts_dir + "/species-0.json"):
        if get(path).content != (root/path.lstrip("/")).read_bytes():
            raise ValueError("Preview release lookup mismatch: " + path)
    if discover and get(discover+"/index.json").content!=(root/discover.lstrip("/")/"index.json").read_bytes():
        raise ValueError("Preview discovery map mismatch")
    for path in topo_archives:
        response=get("/r"+topo+"/"+path.name,{"Range":"bytes=0-126"})
        with path.open("rb") as stream:
            if response.status_code!=206 or response.content!=stream.read(127):
                raise ValueError("Terrain byte range failed")
    if fragments and get(fragments+"/0.json").content!=(fragment_dir/"0.json").read_bytes():
        raise ValueError("Preview trail fragment index mismatch")
    if guides:
        for name in ("index-0.json", "guides-0.bin"):
            if get(guides+"/"+name).content!=(guide_dir/name).read_bytes():
                raise ValueError("Preview trail guide mismatch")
    if get("/").content!=(root/"index.html").read_bytes():
        raise ValueError("Preview shell mismatch")
    thumbnail = (f"photo-{min(pictured)}.webp" if pictured
                 else next((name for name in meta["hashes"] if PHOTO_NAME.fullmatch(name)), None))
    if thumbnail:
        base = photo_path or f"/data/{release}"
        photo = get(f"{base}/{thumbnail}")
        if "image/webp" not in photo.headers.get("Content-Type", "") or photo.content != (root/base.lstrip("/")/thumbnail).read_bytes():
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
        # Pages sends static files whole; the /r/ function (functions/r) must answer with the range.
        result = get(f"/r/data/{release}/{path}", {"Range": f"bytes={offset}-{offset + length - 1}"})
        if result.status_code != 206 or result.content != expected:
            raise ValueError("Preview posting byte range failed")
    for tile in meta["tiles"]:
        path=folder/tile["path"]
        if path.stat().st_size>4*1024**2:
            raise ValueError("Oversize trail archive")
        response=get("/r/data/"+release+"/"+tile["path"],{"Range":"bytes=0-126"})
        with path.open("rb") as stream:
            expected=stream.read(127)
        if response.status_code!=206 or response.content!=expected:
            raise ValueError("Archive byte range failed")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--dir",type=Path,default=Path("dist"))
    parser.add_argument("--preview")
    args=parser.parse_args()
    check(args.dir,args.preview)
