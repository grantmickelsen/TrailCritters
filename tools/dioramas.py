"""Bake small, route-centred terrain grids from the verified local raster snapshot."""
import argparse
import base64
import gzip
import hashlib
import json
import math
from collections import defaultdict
from contextlib import ExitStack
from pathlib import Path

import numpy as np
import osmium
import rasterio
import shapely
from rasterio.fill import fillnodata
from rasterio.vrt import WarpedVRT
from rasterio.windows import Window


def waterways(root, meta):
    # The illustrative guide has no OSM input of its own. Use the same extract
    # as the December California preview when regenerating its checked-in pack.
    inputs = ({"california-261210.osm.pbf":
               "d649f24c9596bd218299eeb0fe8aa716982fddfde5fffca39da4fb9dc3b3da20"}
              if meta["sample"] else meta["inputs"])
    lines, rivers = [], []
    for name, pin in inputs.items():
        if not name.endswith(".osm.pbf"):
            continue
        source = root / name
        with source.open("rb") as f:
            if hashlib.file_digest(f, "sha256").hexdigest() != pin:
                raise ValueError("Unverified waterway snapshot " + name)
        ways = (osmium.FileProcessor(str(source)).with_locations()
                .with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
                .with_filter(osmium.filter.TagFilter(("waterway", "river"), ("waterway", "stream"))))
        factory = osmium.geom.WKBFactory()
        for way in ways:
            tags = way.tags
            if (tags.get("intermittent") == "yes" or tags.get("seasonal", "no") != "no"
                    or tags.get("tunnel", "no") != "no" or tags.get("area") == "yes"):
                continue
            try:
                line = shapely.from_wkb(factory.create_linestring(way))
            except (osmium.InvalidLocationError, RuntimeError):
                continue
            lines.append(line)
            rivers.append(tags["waterway"] == "river")
    return shapely.STRtree(lines), rivers


def channels(index, bounds):
    tree, rivers = index
    west, south, east, north = bounds
    width, height = east - west, north - south
    result = []
    # Preserve OSM's downstream node order, including where a way exits and
    # re-enters the square. Quantize in model space to keep the packs small.
    for i in sorted(tree.query(shapely.box(*bounds))):
        clipped = shapely.clip_by_rect(tree.geometries[i], *bounds)
        for line in shapely.get_parts(clipped):
            if line.length < height / 500:
                continue
            line = line.simplify(height / 1200, preserve_topology=False)
            points = [[round(4096 * (x - west) / width), round(4096 * (north - y) / height)]
                      for x, y in line.coords]
            result.append(dict(river=rivers[i], points=points))
    return result


def shard(key):
    value = 0
    for byte in key.encode():
        value = (value * 31 + byte) % 4096
    return value


def grid(bounds):
    west, south, east, north = bounds
    x, y = (west + east) / 2, (south + north) / 2
    scale = 111320 * math.cos(math.radians(y))
    span = max(120, 1.34 * max((east - west) * scale, (north - south) * 111320))
    dx, dy = span / (2 * scale), span / (2 * 111320)
    n = min(97, max(17, 1 + math.ceil(span / 24)))
    return dict(bounds=[x - dx, y - dy, x + dx, y + dy], size=n)


def read_window(tile, x, y, step, spacing):
    t = tile.transform
    left, top = (x[0] - t.c) / t.a, (y[0] - t.f) / t.e
    dx, dy = spacing[0] / t.a, spacing[1] / t.e
    win = Window(left - dx / 2, top - dy / 2, len(x) * dx, len(y) * dy)
    data = tile.read(1, window=win, out_shape=(len(y), len(x)),
                     resampling=rasterio.enums.Resampling.bilinear if step == 1
                     else rasterio.enums.Resampling.nearest)
    return np.where(data == tile.nodata, np.nan, data)


def sample(src, x, y, step):
    spacing = x[1] - x[0], y[1] - y[0]
    if step in src:
        return read_window(src[step], x, y, step, spacing)
    # Partition at degree boundaries so paths crossing tile edges stay continuous.
    result = np.full((len(y), len(x)), np.nan, dtype=np.float32)
    for west in np.unique(np.floor(x / step).astype(int) * step):
        for south in np.unique(np.floor(y / step).astype(int) * step):
            name = (f"USGS_1_n{south+1:02}w{-west:03}.tif" if step == 1 else
                    f"ESA_WorldCover_10m_2021_v200_N{south:02}W{-west:03}_Map.tif")
            tile = src.get(name)
            if not tile:
                continue
            ix = np.where((x >= west) & (x < west + step))[0]
            iy = np.where((y >= south) & (y < south + step))[0]
            result[np.ix_(iy, ix)] = read_window(tile, x[ix], y[iy], step, spacing)
    return result


def shoreline(tiles, bounds, size):
    # A 97-point mesh can skip entire coves. Keep the water classification
    # close to WorldCover resolution independently of the elevation mesh.
    w, s, e, n = bounds
    count = min(1025, 1 + math.ceil((n - s) * 111320 / 8))
    if count <= size:
        return None
    water = sample(tiles, np.linspace(w, e, count), np.linspace(n, s, count), 3) == 80
    return dict(size=count, bits=base64.b64encode(np.packbits(water)).decode("ascii"))


def build(data, rasters, catalog, output):
    release = json.loads((data / catalog).read_bytes())["release"]
    folder = data / release
    meta = json.loads((folder / "meta.json").read_bytes())
    water = waterways(rasters.parent, meta)
    target = output / release
    target.mkdir(exist_ok=True, parents=True)
    rows = {}
    for file in sorted(folder.glob("trail-*.json")):
        for trail in json.loads(file.read_bytes()).values():
            rows[trail["id"]] = grid(trail["bounds"])
            if hike := trail.get("hike"):
                rows[hike["id"]] = grid(hike["bounds"])
    rows = sorted(rows.items(), key=lambda row: tuple(round(a, 1) for a in row[1]["bounds"][:2]))
    packs = defaultdict(dict)
    with ExitStack() as stack:
        tiles = {}
        local = meta["sample"] or meta.get("baseline")
        pins = json.loads((rasters / "checksums.json").read_bytes()) if local else {
            name: pin for name,pin in meta["inputs"].items() if name.endswith((".tif",".vrt"))
        }
        for name, pin in pins.items():
            source = (rasters if local else rasters.parent) / name
            with source.open("rb") as f:
                if hashlib.file_digest(f, "sha256").hexdigest() != pin:
                    raise ValueError("Unverified raster " + name)
            if not local and source.stem not in ("dem","cover"):
                continue
            tile = stack.enter_context(rasterio.open(source))
            if local:
                tiles[name] = tile
            else:
                step = 1 if source.stem == "dem" else 3
                tiles[step] = stack.enter_context(WarpedVRT(tile, crs="EPSG:4326",
                    resampling=rasterio.enums.Resampling.bilinear if step == 1
                    else rasterio.enums.Resampling.nearest))
        for i, (key, descriptor) in enumerate(rows):
            # Don't retain every expanded grid and channel list after encoding.
            item = descriptor.copy()
            n = item["size"]
            w, s, e, north = item["bounds"]
            x, y = np.linspace(w, e, n), np.linspace(north, s, n)
            z = sample(tiles, x, y, 1)
            cover = np.nan_to_num(sample(tiles, x, y, 3)).astype("uint8")
            z[np.isnan(z) & (cover == 80)] = 0
            if not np.isfinite(z).any():
                continue
            if np.isnan(z).any():
                z = fillnodata(z, mask=np.isfinite(z).astype("uint8"), max_search_distance=2*n)
                item["partial"] = True
            if not np.isfinite(z).all():
                continue
            item.update(z=np.rint(z * 10).astype(int).ravel().tolist(), cover=cover.ravel().tolist())
            if (cover == 80).any() and (cover != 80).any():
                mask = shoreline(tiles, item["bounds"], n)
                if mask:
                    item["shore"] = mask
            flows = channels(water, item["bounds"])
            if flows:
                item["channels"] = flows
            packs[0 if meta["sample"] else shard(key)][key] = json.dumps(item, separators=(",", ":"))
            if i % 5000 == 0:
                print(release, i, "/", len(rows), flush=True)
    for index, entries in packs.items():
        body = "{" + ",".join(json.dumps(k) + ":" + v for k, v in entries.items()) + "}"
        (target / f"{index}.bin").write_bytes(gzip.compress(body.encode(), compresslevel=5, mtime=0))
    print(release, sum(map(len, packs.values())), "grids in", len(packs), "packs", flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--california", action="store_true")
    parser.add_argument("--input",type=Path,default=Path(".inputs"))
    args = parser.parse_args()
    build(Path("public/data"), args.input/"rasters",
          "baseline.json" if args.california else "current.json", Path("public/terrain"))
