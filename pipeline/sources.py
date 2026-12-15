"""Pinned local inputs. Raw identity and occurrence rows stay in the private build directory."""
from collections import Counter, defaultdict
import json
import math
from pathlib import Path
import xml.etree.ElementTree as ET

import duckdb
import geopandas as gp
import numpy as np
import rasterio
from pyproj import Transformer
import shapely
from shapely import STRtree

from .build import digest
from .curation import hiker, join, trim, usgs_trail
from .common_names import INPUT as NAME_INPUT, SOURCE as NAME_SOURCE, add_common_names
from .evidence import INAT, EBIRD, RIGHTS
from .geometry import ascent, catalog, fold, lines, longest_overlap, osm, reconcile

COVER = {10:"Tree cover",20:"Shrubland",30:"Grassland",40:"Cropland",50:"Built-up",
         60:"Bare ground",70:"Snow and ice",80:"Permanent water",90:"Herbaceous wetland",
         95:"Mangroves",100:"Moss and lichen"}


def polygons(path, field, where=None):
    # OGR can return zero rows when the attribute filter uses an omitted column.
    columns = None if where else [field]
    frame = gp.read_file(path,columns=columns,where=where).dropna(subset=[field,"geometry"]).to_crs(3310)
    if frame.empty:
        raise ValueError(f"Empty boundary layer: {path}")
    shapely.prepare(frame.geometry.array)
    return STRtree(frame.geometry), list(frame[field].astype(str))


class Raster:
    def __init__(self,path):
        self.src = rasterio.open(path)
        self.convert = Transformer.from_crs(3310,self.src.crs,always_xy=True).transform

    def read(self,points):
        coords = [self.convert(p.x,p.y) for p in points]
        for sample in self.src.sample(coords,masked=True):
            yield float(sample[0]) if not sample.mask[0] and math.isfinite(sample[0]) else None

    def cover(self,point):
        return COVER.get(next(self.read([point])))

    def covers(self, points):
        return [COVER.get(value) for value in self.read_many(np.asarray(points))]

    def read_many(self, points):
        from .terrain import read_blocks
        coords = np.column_stack(self.convert(*points.T))
        columns, rows = (~self.src.transform) * (coords[:,0], coords[:,1])
        within = (columns >= 0) & (columns < self.src.width) & (rows >= 0) & (rows < self.src.height)
        values = np.full(len(coords), np.nan)
        values[within] = read_blocks(self.src, coords[within])
        return values


def mosaic_path(root, stem):
    return root/(stem + (".tif" if (root/(stem+".tif")).is_file() else ".vrt"))


def numbered_trails(features):
    groups = defaultdict(dict)
    for feature in features:
        number = feature.trailnumbe
        if isinstance(number, str) and fold(number) not in {"", "0", "none", "na", "n a", "unknown"}:
            groups[feature.sourceda_1, fold(number), fold(feature.name)]["usgs-"+feature.permanenti] = feature
    for group in groups.values():
        if len(group) < 2:
            continue
        vertices = {key: set(map(tuple, shapely.get_coordinates(row.geometry))) for key, row in group.items()}
        owners = defaultdict(list)
        for key, points in vertices.items():
            for point in points:
                owners[point].append(key)
        unused = set(group)
        for seed in sorted(group):
            if seed not in unused:
                continue
            parts, pending = {}, [seed]
            while pending:
                key = pending.pop()
                if key in unused:
                    unused.remove(key)
                    parts[key] = group[key].geometry
                    for point in vertices[key]:
                        pending.extend(owners.pop(point, ()))
            if len(parts) > 1:
                yield seed, group[seed].name, parts


def assemble(root, *, hikes=False):
    from .route_pilot import refuge_route, reviewed_connector, yosemite

    boundary = gp.read_file(root/"state.zip",where="STATEFP='06'").to_crs(3310).geometry.iloc[0]
    shapely.prepare(boundary)
    ways,routes,nodes,network = osm(next(root.glob("*.osm.pbf")))
    frame = gp.read_file(root/"usgs.zip",columns=["name","permanenti","hikerpedes","sourceda_1","trailnumbe",
                                                  "trailtype"]).to_crs(3310)
    features = list(frame.dropna(subset=["permanenti","name","geometry"]).itertuples())
    trails = [r for r in features if usgs_trail(r, network)]
    usgs = [("usgs-"+r.permanenti,r.name,r.geometry) for r in trails]
    rows = catalog(ways, routes, usgs, boundary, nodes=nodes, connectors=reviewed_connector(ways),
                   source_routes=refuge_route(features),
                   numbered_routes=numbered_trails(row for row in trails
                                                   if hiker(row) and isinstance(row.sourceda_1, str)))
    rows = trim(join(rows, network))
    if hikes:
        yosemite(rows, ways, Raster(mosaic_path(root, "dem")))
    return rows


def enrich(rows,root,full=True):
    counties = polygons(root/"county.zip","NAME","STATEFP='06'")
    regions = polygons(root/"epa.zip","US_L3CODE")
    parks = polygons(root/"parks.gpkg","name") if full else None
    dem = Raster(mosaic_path(root,"dem")) if full else None
    cover = Raster(mosaic_path(root,"cover")) if full else None
    for row in rows:
        geom = row["geom"]
        county = longest_overlap(geom,counties)
        area = longest_overlap(geom,parks) or (county+" County" if county else "Unavailable")
        region = longest_overlap(geom,regions,"unknown")
        row.update(area=area,region=region,habitats=[],gain_m=None,difficulty=None)
    if full and rows:
        from .terrain import coordinates
        paths = [coordinates(lines(row["geom"])) for row in rows]
        offsets = np.cumsum([len(points) for points in paths[:-1]])
        points = np.concatenate(paths)
        elev = np.split(dem.read_many(points), offsets)
        habitats = np.split(cover.read_many(points), offsets)
        for row, z, habitat in zip(rows, elev, habitats):
            if np.isfinite(z).all():
                row["gain_m"],row["difficulty"] = ascent(row["geom"], z.tolist())
            hits = Counter(COVER[c] for c in habitat if c in COVER)
            row["habitats"] = [name for name,n in hits.most_common(3) if n >= hits.total()*.1]
    return cover


def observations(root):
    db = duckdb.connect()
    db.execute("SET threads=2")
    db.execute("SET preserve_insertion_order=false")
    identity = db.read_parquet(str(root/"identity.parquet"))
    identity.create_view("identity")
    db.read_parquet(str(root/"occurrences.parquet")).create_view("occurrences")
    # The validated iNaturalist companion export records explicit nulls for open status.
    # The production companion agrees with GBIF within 0.00001° on each axis.
    # Add two metres for that displacement and retain the larger uncertainty.
    radius = ("greatest(o.accuracy,i.source_accuracy)+2" if "source_accuracy" in identity.columns
              else "o.accuracy")
    query = f"""
    SELECT o.*, i.observer, i.obscured, i.geoprivacy, i.taxon_geoprivacy,
           {radius} AS section_accuracy,
           (isfinite(o.lng) AND isfinite(o.lat) AND o.lng BETWEEN -180 AND 180
             AND o.lat BETWEEN -90 AND 90) AS valid_point
    FROM occurrences o LEFT JOIN identity i ON o.occurrence = i.occurrence
    ORDER BY o.dataset,o.occurrence,o.date
    """
    cursor = db.execute(query)
    keys = [field[0] for field in cursor.description]
    while batch:=cursor.fetchmany(8192):
        for values in batch:
            row = dict(zip(keys,values))
            row["public"] = (row["dataset"]==INAT and row["valid_point"] and row["obscured"] is False
                             and row["geoprivacy"] in (None,"open") and row["taxon_geoprivacy"] in (None,"open"))
            if row["dataset"] == EBIRD:
                row["stationary"] = False  # Audited archive lacks point accuracy.
            yield row
    db.close()


def inputs(manifest):
    root = manifest.parent
    config = json.loads(manifest.read_text())
    required = {"state.zip","county.zip","usgs.zip","parks.gpkg","epa.zip",
                "taxa.json","identity.parquet","occurrences.parquet"}
    for stem in ("dem","cover"):
        path = mosaic_path(root,stem)
        required.add(path.name)
        if path.suffix == ".vrt":
            for element in ET.parse(path).iter("SourceFilename"):
                name = element.text or ""
                if Path(name).name != name or not name.endswith(".tif") or element.get("relativeToVRT") != "1":
                    raise ValueError("Unexpected virtual mosaic source")
                required.add(name)
    required.update(p.name for p in root.glob("*.osm.pbf"))
    required.update(p.name for p in root.glob("*.tif.*"))
    required.update(p.name for p in root.glob("registry.json"))
    if not required.issubset(config["inputs"]) or not config["dois"] or not config["query"]:
        raise ValueError("Missing source checksum, query or GBIF download DOI")
    for name,sha in config["inputs"].items():
        if digest(root/name)!=sha:
            raise ValueError("Checksum mismatch for "+name)
    rows = assemble(root, hikes=True)
    print(f"Assembled {len(rows):,} catalog trails", flush=True)
    registry = root/"registry.json"
    versions = reconcile(rows,json.loads(registry.read_text()) if registry.exists() else {})
    (root/"next-registry.json").write_text(json.dumps(versions,sort_keys=True))
    cover = enrich(rows,root)
    print(f"Sampled terrain for {len(rows):,} catalog trails", flush=True)
    source_taxa = json.loads((root/"taxa.json").read_text(encoding="utf8"))
    taxa = {}
    for sid,raw in source_taxa.items():
        s = {k:raw[k] for k in ("id","name","scientific","group","description","aliases")}
        s.update({k:raw.get(k) for k in ("order","taxon","media")})
        taxa[sid] = s
        if not sid.isdecimal() or s["id"]!=sid:
            raise ValueError("Expected accepted GBIF species key")
        photo = s.get("media")
        if not (photo and photo.get("license") in RIGHTS and photo.get("creator")
                and all(str(photo.get(k)).startswith("https://") for k in ("source","url","licenseUrl"))
                and "modification" in photo):
            s["media"] = None
        else:
            s["media"] = {k:photo[k] for k in ("license","creator","source","url","licenseUrl","modification")}
        if not str(s.get("taxon")).startswith("https://www.inaturalist.org/taxa/"):
            s["taxon"] = None
    aliases = dict(trail=versions["redirects"],retired=versions["retired"],species=config.get("taxonRedirects",{}))
    meta = {key:config[key] for key in ("inputs","cutoff","dois","query","sources")}
    if NAME_INPUT in config["inputs"]:
        meta["sources"][NAME_SOURCE] = add_common_names(taxa, root/NAME_INPUT)
    return rows,taxa,observations(root),cover,dict(meta,sample=False),aliases
