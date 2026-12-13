"""Prepare the local monthly production manifest from verified spatial and wildlife inputs."""
import argparse
from datetime import date
import json
import os
from pathlib import Path
import shutil
import xml.etree.ElementTree as ET
from contextlib import ExitStack

import rasterio

from .build import digest
from .common_names import INPUT as NAME_INPUT
from .gbif import request
from .identity import convert
from .normalize import normalize
from .publisher import download


def link(source, dest):
    if dest.exists():
        if not os.path.samefile(source, dest) and digest(source) != digest(dest):
            raise ValueError("A different input already exists at " + str(dest))
        return
    try:
        os.link(source, dest)
    except OSError:
        shutil.copyfile(source, dest)


def mosaic(paths, target):
    """Make a relocatable VRT over the original, checksum-pinned native grid."""
    with ExitStack() as stack:
        tiles = [stack.enter_context(rasterio.open(p)) for p in paths]
        first = tiles[0]
        dx, dy = first.res
        west, north = min(t.bounds.left for t in tiles), max(t.bounds.top for t in tiles)
        tree = ET.Element("VRTDataset", rasterXSize=str(round((max(t.bounds.right for t in tiles)-west)/dx)),
                          rasterYSize=str(round((north-min(t.bounds.bottom for t in tiles))/dy)))
        ET.SubElement(tree,"SRS").text = first.crs.to_wkt()
        ET.SubElement(tree,"GeoTransform").text = ",".join(map(str,(west,dx,0,north,0,-dy)))
        dtype = {"uint8":"Byte","float32":"Float32"}[first.dtypes[0]]
        band = ET.SubElement(tree,"VRTRasterBand",dataType=dtype,band="1")
        ET.SubElement(band,"NoDataValue").text = str(first.nodata)
        for path, tile in zip(paths,tiles):
            x = (tile.bounds.left-west)/dx
            y = (north-tile.bounds.top)/dy
            if (tile.crs != first.crs or tile.dtypes != first.dtypes or tile.nodata != first.nodata
                    or tile.transform.b or tile.transform.d or abs(tile.res[0]-dx)>1e-12
                    or abs(tile.res[1]-dy)>1e-12 or max(abs(x-round(x)),abs(y-round(y)))>0.01):
                raise ValueError("Incompatible source grid " + path.name)
            source = ET.SubElement(band,"ComplexSource")
            ET.SubElement(source,"SourceFilename",relativeToVRT="1").text = path.name
            ET.SubElement(source,"SourceBand").text = "1"
            size = dict(xSize=str(tile.width),ySize=str(tile.height))
            ET.SubElement(source,"SrcRect",xOff="0",yOff="0",**size)
            ET.SubElement(source,"DstRect",xOff=str(round(x)),yOff=str(round(y)),**size)
            ET.SubElement(source,"NODATA").text = str(tile.nodata)
        temp = target.with_suffix(".tmp")
        ET.ElementTree(tree).write(temp,encoding="utf-8",xml_declaration=True)
        temp.replace(target)


def prepare_spatial(root, month_root, geometry):
    meta = json.loads((geometry/"meta.json").read_bytes())
    if not meta.get("baseline"):
        raise ValueError("Expected the verified California terrain catalog")
    pins = meta["inputs"]
    result = {}
    for name in ("parks.gpkg","state.zip","county.zip","usgs.zip","epa.zip",
                 next(k for k in pins if k.endswith(".osm.pbf"))):
        if digest(root/name) != pins[name]:
            raise ValueError("Spatial input mismatch: " + name)
        link(root/name,month_root/name)
        result[name] = pins[name]
    for name, prefix in (("dem.vrt","USGS_"),("cover.vrt","ESA_")):
        paths = sorted(root/"rasters"/k for k in pins if k.startswith(prefix) and k.endswith(".tif"))
        if not paths or any(digest(p) != pins[p.name] for p in paths):
            raise ValueError("Missing or changed tiles for " + name)
        for path in paths:
            link(path,month_root/path.name)
            result[path.name] = pins[path.name]
        mosaic(paths,month_root/name)
        result[name] = digest(month_root/name)
        print("Verified",name,len(paths),"tiles",flush=True)
    return meta["sources"], result


def prepare(root, month, spatial_only, csv_companion=False, publisher_observations=None):
    data = Path("public/data")
    geometry = data/json.loads((data/"baseline.json").read_bytes())["release"]
    target = root / str(month)[:7]
    target.mkdir(parents=True,exist_ok=True)
    sources, pins = prepare_spatial(root,target,geometry)
    if spatial_only:
        print("Spatial inputs ready in", target)
        return
    request(root,month)
    job = json.loads((root/f"gbif-{month}.json").read_bytes())
    archive = root / (job["key"]+".zip")
    link(archive,target/archive.name)
    pins[archive.name] = job["sha256"]
    if csv_companion:
        provenance = {"exports": convert(root/"inaturalist",target/"identity.parquet")}
        publisher = None
        source = "Public-coordinate CSV companion"
    else:
        if publisher_observations:
            publisher = publisher_observations
            provenance = json.loads(publisher.with_suffix(".json").read_bytes())
            if digest(publisher) != provenance["sha256"]:
                raise ValueError("Publisher observation archive does not match its checksum")
        else:
            publisher, provenance = download(root,month)
        link(publisher,target/publisher.name)
        pins[publisher.name] = provenance["sha256"]
        source = "iNaturalist Darwin Core archive, " + provenance["modified"]
    normalize(archive,target,publisher)
    for name in ("identity.parquet","occurrences.parquet","taxa.json"):
        pins[name] = digest(target/name)
    from .trail_sections import INPUT
    for name in (INPUT, NAME_INPUT):
        if (root/name).is_file():
            link(root/name,target/name)
            pins[name] = digest(target/name)
    if (root/"registry.json").is_file():
        link(root/"registry.json",target/"registry.json")
        pins["registry.json"] = digest(target/"registry.json")
    sources.update(GBIF=job["created"], iNaturalist=source)
    config = dict(cutoff=str(month)+"T00:00:00Z", sources=sources, inputs=pins,
                  query=job["query"], dois=[job["doi"]], companion=provenance)
    pending = target/"snapshot.tmp"
    pending.write_text(json.dumps(config,indent=2))
    pending.replace(target/"snapshot.json")
    print("Verified production manifest", target/"snapshot.json")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--root",type=Path,default=Path(".inputs"))
    parser.add_argument("--month",type=date.fromisoformat,required=True)
    parser.add_argument("--spatial-only",action="store_true")
    evidence = parser.add_mutually_exclusive_group()
    evidence.add_argument("--csv-companion",action="store_true",help="Use existing exports instead of the public publisher archive")
    evidence.add_argument("--publisher-observations",type=Path,help="Use a checksum-pinned publisher ZIP subset")
    args = parser.parse_args()
    if args.month.day != 1:
        parser.error("--month must be the first day of the month")
    prepare(args.root,args.month,args.spatial_only,args.csv_companion,args.publisher_observations)
