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
from .posting_packs import pack_postings
from .thumbnails import INPUT as MEDIA_INPUT, PHOTO_BYTES, PHOTO_NAME, attach, local_photo, search_thumbnail, valid_media

web = Transformer.from_crs(3310,3857,always_xy=True).transform
MAX_SITE_FILES = 18000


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


def species_terms(taxon):
    return sorted({fold(name) for name in [taxon["name"], taxon["scientific"], *taxon["aliases"]]})


def search_grams(items):
    return sorted({term[i:i+3] for item in items for term in item["terms"] for i in range(len(term)-2)})


def posting_index(postings, put, compact):
    def reference(path, rows):
        bounds = list(zip(*(r["bounds"] for r in rows)))
        return dict(path=path, bounds=[min(bounds[0]), min(bounds[1]), max(bounds[2]), max(bounds[3])])

    index, shared = {}, {}
    number, size = 0, 2

    def flush():
        nonlocal number, size
        if shared:
            path = put(f"posts-{number}.json", shared)
            index.update({sid: [reference(path, rows)] for sid, rows in shared.items()})
            shared.clear()
            number += 1
            size = 2

    for i, (sid, rows) in enumerate(sorted(postings.items())):
        ordered = sorted(rows, key=lambda r: r["anchor"])
        if compact and 0 < len(ordered) <= 8:
            entry = len(encode({sid: ordered}))
            if entry <= 4 * 1024:
                if len(shared) == 16 or size + entry > 16 * 1024:
                    flush()
                shared[sid] = ordered
                size += entry
                continue
        index[sid] = [reference(put(f"post-{i}-{j}.json", part), part)
                      for j, part in enumerate(chunks(ordered))]
    flush()
    return index


def validate_hike(hike, species):
    segments = hike["segments"]
    w, s, e, n = hike["bounds"]
    for segment in segments.values():
        if any(not (w <= x <= e and s <= y <= n) for x, y in segment["line"]):
            raise ValueError("Hike segment lies outside its terrain bounds")
        if report := segment.get("report"):
            for sid, (hits, visits) in report["reports"].items():
                if (sid not in species or not RULES["profileDetections"] <= hits <= visits
                        or visits < RULES["profileVisits"]):
                    raise ValueError("Invalid hike report")
    options = set()
    for option in hike["options"]:
        if option["id"] in options or len(option["profile"]) == 1:
            raise ValueError("Invalid hike option")
        options.add(option["id"])
        last = None
        for step in option["steps"]:
            segment = segments.get(step.lstrip("-"))
            if not segment:
                raise ValueError("Hike references an unknown segment")
            first, end = segment["line"][0], segment["line"][-1]
            if step.startswith("-"):
                first, end = end, first
            if last is not None and last != first:
                raise ValueError("Disconnected hike option")
            last = end


def emit(folder, trails, taxa, meta, aliases, sections=None, nearby=None):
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
        if row.get("fragments"):
            trail["mapped_network"] = True
        if "hike" in row:
            trail["hike"] = row["hike"]
        trail_data[trail["id"]] = trail
        basic = {k:trail[k] for k in ("id","name","area","anchor","bounds","region","rich")}
        terms = {fold(x) for x in [trail["name"], *trail["aliases"]]}
        if "hike" in trail:
            terms.add(fold(trail["hike"]["title"]))
        search.append(dict(**basic,kind="trail",terms=sorted(terms)))
        for pair in trail["rows"]:
            postings[pair["species_id"]].append(dict(**basic, **pair, lines=trail["lines"]))
    for taxon in taxa.values():
        search.append(dict(id=taxon["id"],name=taxon["name"],group=taxon["group"],kind="species",
                           terms=species_terms(taxon), areas=sorted({(int(p['bounds'][0]//1),int(p['bounds'][1]//1),int(p['bounds'][2]//1)+1,int(p['bounds'][3]//1)+1) for p in postings[taxon['id']]})))
        if (thumbnail := search_thumbnail(taxon)):
            search[-1]["thumbnail"] = thumbnail
    paths = {"trail":pack("trail",trail_data),"species":pack("species",taxa),"credits":{}}
    if sections:
        paths["sections"] = pack("sections", sections)
    if nearby is not None:
        paths["nearby"] = pack("nearby", nearby)
    paths["postings"] = posting_index(postings, put, compact=not meta["sample"])
    paths["search"] = []
    for i,part in enumerate(chunks(sorted(search,key=lambda x:x["terms"][0]))):
        paths["search"].append(dict(path=put(f"search-{i}.json",part),grams=search_grams(part)))
    meta["overview"] = [dict(id=r["id"],name=r["name"],area=r["area"],anchor=r["anchor"],
                             rich=r["rich"],count=len(r["rows"])) for r in trails[:24]]
    meta["database"] = []
    for i,batch in enumerate(chunks([{k:v for k,v in t.items() if k not in ("rows","visits","rich","hike")}
                                     for t in trail_data.values()])):
        meta["database"].append(put(f"geometry-{i}.json",batch))
    if not (meta["sample"] or meta.get("baseline") or meta.get("localReview")):
        public = sum(p.is_file() for p in Path("public").rglob("*")
                     if p.parts[1] not in ("data", "terrain"))
        # Allow for the terrain buckets, search index and compiled app shell.
        if len(list(folder.iterdir())) + public + 4096 + 64 + 100 > MAX_SITE_FILES:
            unpacked, count = pack_postings(folder, folder, paths["postings"])
            for name in unpacked:
                (folder/name).unlink()
            print(f"Packed {len(unpacked):,} posting files into {count:,} archives", flush=True)
    meta["manifest"] = put("index.json",paths)
    meta["hashes"] = {p.name:digest(p) for p in folder.iterdir()}
    meta["scoring"] = RULES
    put("meta.json",meta)
    validate(folder)


def validate(folder, photos_replaced=False):
    """Check a release. A staged site whose photos come from photos/ leaves out the release's own."""
    schema = json.loads(Path("public/schemas/release.json").read_text(encoding="utf8"))
    meta = json.loads((folder/"meta.json").read_text(encoding="utf8"))
    jsonschema.validate(meta,schema)
    paths = json.loads((folder/meta["manifest"]).read_text(encoding="utf8"))
    hashes = {name: value for name, value in meta["hashes"].items()
              if not (photos_replaced and PHOTO_NAME.fullmatch(name))}
    if set(hashes) != {p.name for p in folder.iterdir() if p.name != "meta.json"}:
        raise ValueError("Release contains unverified or missing assets")
    required = {meta["manifest"], meta["aliases"], "relief.webp", *meta["database"]}
    for kind in ("trail", "species", "credits"):
        required.update(paths[kind].values())
    section_paths = paths.get("sections", {})
    nearby_paths = paths.get("nearby", {})
    if section_paths and (not meta["sources"].get("Overture Maps") or meta["sample"] or meta.get("baseline")
                          or not section_paths.keys() <= paths["trail"].keys()):
        raise ValueError("Invalid Overture section manifest")
    if not meta["sample"] and paths["credits"]:
        raise ValueError("Individual observation credits are private")
    required.update(section_paths.values())
    required.update(nearby_paths.values())
    required.update(tile["path"] for tile in meta["tiles"])
    required.update(piece["path"] for piece in paths["search"])
    pack_sizes = {}
    for sid, shards in paths["postings"].items():
        if sid not in paths["species"]:
            raise ValueError("Unknown species in postings")
        for piece in shards:
            name = piece["path"]
            required.add(name)
            if "range" in piece:
                offset, length = piece["range"]
                if (not name.startswith("posting-pack-") or not name.endswith(".bin")
                        or type(offset) is not int or type(length) is not int or offset < 0 or length <= 0):
                    raise ValueError("Invalid posting byte range")
                if name not in pack_sizes:
                    pack_sizes[name] = (folder/name).stat().st_size
                if offset + length > pack_sizes[name]:
                    raise ValueError("Posting byte range exceeds its archive")
    if not required.issubset(meta["hashes"]):
        raise ValueError("Unverified shard reference")
    if any((folder/t["path"]).stat().st_size > 4*1024**2 for t in meta["tiles"]):
        raise ValueError("Oversize map archive")
    for name, expected in hashes.items():
        if digest(folder/name) != expected:
            raise ValueError(name)
    packed = defaultdict(set)
    for sid, shards in paths["postings"].items():
        for piece in shards:
            if piece["path"].startswith("posts-"):
                packed[piece["path"]].add(sid)
    for name, species in packed.items():
        file = folder/name
        if file.stat().st_size > 16 * 1024:
            raise ValueError("Oversize shared species shard")
        shard = json.loads(file.read_bytes())
        if set(shard) != species or any(not rows or any(r["species_id"] != sid for r in rows)
                                        for sid, rows in shard.items()):
            raise ValueError("Invalid shared species shard")
    thumbnails, hikes = {}, {}
    for kind in ("trail","species"):
        validator = jsonschema.Draft202012Validator({"$defs": schema["$defs"], "$ref": f"#/$defs/{kind}"})
        for name in set(paths[kind].values()):
            for item in json.loads((folder/name).read_text(encoding="utf8")).values():
                validator.validate(item)
                if paths[kind].get(item["id"])!=name or (kind=="trail" and item["version"]!=meta["release"]):
                    raise ValueError("Invalid shard identity or version")
                if hike := item.get("hike"):
                    if hike["id"] in paths["trail"] or hikes.setdefault(hike["id"], hike) != hike:
                        raise ValueError("Conflicting hike data")
                    validate_hike(hike, paths["species"])
                if kind == "species" and (item.get("media") or {}).get("url", "").startswith("/"):
                    file = search_thumbnail(item)
                    if (item["media"]["url"] != local_photo(meta["release"], item["id"]) or not file
                            or file not in meta["hashes"]
                            or (file in hashes and (folder/file).stat().st_size > PHOTO_BYTES)
                            or not valid_media(item["media"])):
                        raise ValueError("Invalid or missing species thumbnail")
                    thumbnails[item["id"]] = file
                for row in item.get("rows",[]):
                    if row["species_id"] not in paths["species"] or not 1 <= row["k"] <= row["n"]:
                        raise ValueError("Invalid visit counts or species reference")
                    if not meta["sample"] and row["reference"] is not None:
                        raise ValueError("Individual observation links are private")
    if set(thumbnails.values()) != {name for name in meta["hashes"] if PHOTO_NAME.fullmatch(name)}:
        raise ValueError("Orphan species thumbnail")
    if thumbnails:
        seen = set()
        for shard in paths["search"]:
            for hit in json.loads((folder/shard["path"]).read_bytes()):
                expected = thumbnails.get(hit["id"]) if hit["kind"] == "species" else None
                if hit.get("thumbnail") != expected:
                    raise ValueError("Search thumbnail differs from its species card")
                if expected:
                    seen.add(hit["id"])
        if seen != set(thumbnails):
            raise ValueError("Missing thumbnail species in search")
    section_validator = jsonschema.Draft202012Validator(schema["$defs"]["section"])
    for name in set(section_paths.values()):
        shard = json.loads((folder/name).read_bytes())
        if set(shard) != {tid for tid, path in section_paths.items() if path == name}:
            raise ValueError("Invalid section shard identity")
        for areas in shard.values():
            if not isinstance(areas, list) or not areas:
                raise ValueError("Invalid section list")
            for section in areas:
                section_validator.validate(section)
                for sid, (hits, visits) in section["reports"].items():
                    if (sid not in paths["species"] or not RULES["profileDetections"] <= hits <= visits
                            or visits < RULES["profileVisits"]):
                        raise ValueError("Invalid section visit counts or species reference")
    nearby_shards = defaultdict(set)
    for area, name in nearby_paths.items():
        nearby_shards[name].add(area)
    nearby_validator = jsonschema.Draft202012Validator(schema["$defs"]["nearby"])
    for name, areas in nearby_shards.items():
        shard = json.loads((folder/name).read_bytes())
        nearby_validator.validate(shard)
        if set(shard) != areas:
            raise ValueError("Invalid nearby shard identity")
        for rows in shard.values():
            species = {row["species_id"] for row in rows}
            if len(species) != len(rows) or not species <= paths["species"].keys() or any(
                row["k"] > row["n"] for row in rows
            ):
                raise ValueError("Invalid nearby visit counts or species reference")
    if any(p.stat().st_size>24*1024**2 for p in folder.iterdir()) or len(meta["hashes"])>17900:
        raise ValueError("Static asset budget exceeded")


def build(output=Path("public/data"), source=None, overture=None):
    output.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output) as tmp:
        folder = Path(tmp)/"release"
        folder.mkdir()
        section_evidence = None
        if source:
            from .sources import inputs, mosaic_path
            from .trail_sections import INPUT, SectionEvidence, load
            trails,taxa,records,cover,meta,aliases = inputs(source)
            habitat = cover.cover
            habitat_batch = cover.covers
            if overture is None and INPUT in meta["inputs"]:
                overture = source.parent / INPUT
            if overture is not None:
                version, spans = load(overture)
                meta["sources"]["Overture Maps"] = version
                meta["inputs"][INPUT] = digest(overture)
                section_evidence = SectionEvidence(trails, spans)
            dem_relief(mosaic_path(source.parent,"dem"),folder/"relief.webp")
        else:
            if overture is not None:
                raise ValueError("Overture sections require a real wildlife source")
            trails,taxa,records = sample()
            habitat = lambda point:"Tree cover"
            habitat_batch = None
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
        nearby = {}
        coverage, exclusions = aggregate(trails,taxa,records,datetime.fromisoformat(meta["cutoff"]),
                                         habitat,statewide,section_evidence,nearby,habitat_batch)
        coverage["nearbyAreas"] = len(nearby)
        if statewide is not None:
            meta["statewideRankings"] = "statewide-rankings.json"
            (folder/meta["statewideRankings"]).write_bytes(encode(statewide))
        meta.update(coverage=coverage,exclusions=exclusions)
        sections = section_evidence.output() if section_evidence else None
        if section_evidence:
            section_evidence.attach_hike_reports()
        if sections:
            coverage["withSections"] = len(sections)
        if source:
            print(f"Writing statewide release with {coverage['withRecords']:,} wildlife guides", flush=True)
            if MEDIA_INPUT in meta["inputs"]:
                thumbs = attach(source.parent / MEDIA_INPUT, folder, meta["release"], taxa)
                meta["sources"]["Wildlife thumbnails"] = "iNaturalist photo rights from the pinned GBIF multimedia export"
                print(f"Attached {len(thumbs):,} wildlife thumbnails", flush=True)
        emit(folder,trails,taxa,meta,aliases,sections,nearby)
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
    parser.add_argument("--overture",type=Path,help="Private Overture span input from tools.overture.export")
    args = parser.parse_args()
    build(args.out,args.source,args.overture)
