"""Statewide topographic base for the 2D map: elevation tiles and contour lines.

Reads the USGS 3DEP 1 arc-second rasters and the Census state outlines already
used by the pipeline, and writes tile archives of at most 4 MiB each, the size
the site's byte-range function (src/byte-range.ts) reads quickly.

  python tools/topo.py --inputs .inputs --out public/topo

Needs contourpy besides requirements.lock. The output is about elevation only, so
it doesn't change with the monthly wildlife release. src/topo.ts reads it.
"""
import argparse
from concurrent.futures import ProcessPoolExecutor
from gzip import compress
import hashlib
import io
import json
import math
from pathlib import Path
import shutil

import geopandas
import mapbox_vector_tile
import mercantile
import numpy as np
from PIL import Image
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import write
import rasterio
from rasterio.transform import from_bounds
from rasterio.warp import Resampling, reproject, transform_bounds
import shapely
from shapely import LineString, MultiLineString, box, prepare

MIN, MAX = 7, 12
# Neighbouring terrain kept past the state line, in degrees. The map covers it with a wash.
MARGIN = 0.05
FRAME = (-125.2, 31.9, -113.4, 43.0)
ARCHIVE_LIMIT = 3_900_000
FOOT = 0.3048
SIZE, PAD = 256, 8
EXTENT = 2048


def outlines(states):
    """California, and the neighbouring land the map washes out."""
    frame = geopandas.read_file(f"zip://{states}").to_crs(4326).set_index("STUSPS").geometry
    california = frame["CA"]
    # Census has no outline for Mexico: take the land south of California, east of its coast.
    baja = box(-117.13, FRAME[1], FRAME[2], 32.75)
    land = shapely.union_all([frame["OR"], frame["NV"], frame["AZ"], baja]).intersection(box(*FRAME))
    outside = land.difference(california.buffer(0.0004)).simplify(0.001)
    parts = [p for p in getattr(outside, "geoms", [outside]) if p.area > 0.001]
    return california, shapely.set_precision(shapely.MultiPolygon(parts), 0.0001)


def block_elevation(block, rasters):
    """Elevation in meters on a z8 tile's z12 pixel grid, with PAD pixels on each side."""
    n = 2 ** (MAX - block.z) * SIZE
    west, south, east, north = mercantile.xy_bounds(block)
    pixel = (east - west) / n
    bounds = (west - PAD * pixel, south - PAD * pixel, east + PAD * pixel, north + PAD * pixel)
    total = n + 2 * PAD
    transform = from_bounds(*bounds, total, total)
    lonlat = transform_bounds("EPSG:3857", "EPSG:4269", *bounds)
    result = np.full((total, total), np.nan, "float32")
    for path in rasters:
        with rasterio.open(path) as source:
            b = source.bounds
            if b.left >= lonlat[2] or b.right <= lonlat[0] or b.bottom >= lonlat[3] or b.top <= lonlat[1]:
                continue
            part = np.full_like(result, np.nan)
            reproject(rasterio.band(source, 1), part, dst_transform=transform, dst_crs="EPSG:3857",
                      src_nodata=source.nodata, dst_nodata=np.nan, resampling=Resampling.bilinear)
            result = np.where(np.isnan(result), part, result)
    return np.where(np.isnan(result) | (result < -120), 0, result).astype("float32")


def halve(grid):
    return (grid[::2, ::2] + grid[1::2, ::2] + grid[::2, 1::2] + grid[1::2, 1::2]) / 4


def dem_tile(grid, zoom):
    """Terrarium-encoded lossless WebP. Steps grow with pixel size, far below what shading shows."""
    step = 0.5 * 2 ** (MAX - zoom)
    value = np.round((np.round(grid / step) * step + 32768) * 256).astype("int64")
    rgb = np.stack([value >> 16, (value >> 8) & 255, value & 255], -1).astype("uint8")
    out = io.BytesIO()
    Image.fromarray(rgb).save(out, "WEBP", lossless=True, quality=60, method=4)
    return out.getvalue()


def contour_tile(feet, every, major, tolerance):
    """Contours of a padded square grid in feet, as a vector tile, or None when there are none."""
    from contourpy import contour_generator
    count = feet.shape[0]
    inner = count - 2 * 4
    # Sample centers in tile units, y down from the top as in the grid; MVT y runs up.
    axis = (np.arange(count) - 4 + 0.5) * EXTENT / inner
    make = contour_generator(axis, EXTENT - axis, feet)
    low, high = float(feet.min()), float(feet.max())
    minor, features = [], []
    for level in range(math.floor(low / every + 1) * every, math.ceil(high), every):
        if level == 0:
            continue
        lines = []
        for line in make.lines(level):
            shape = LineString(line)
            # Drop specks: small closed rings. Open lines continue in the next tile.
            if shape.is_closed and shape.length < EXTENT / 24:
                continue
            shape = shapely.clip_by_rect(shape, -24, -24, EXTENT + 24, EXTENT + 24).simplify(tolerance)
            for part in getattr(shape, "geoms", [shape]):
                points = np.round(np.asarray(part.coords)).astype(int) if not part.is_empty else []
                if len(points) > 1:
                    keep = np.append(True, np.any(np.diff(points, axis=0) != 0, axis=1))
                    if keep.sum() > 1:
                        lines.append(points[keep].tolist())
        if not lines:
            continue
        if level % major:
            minor += lines
        else:
            features.append(dict(geometry=MultiLineString(lines), properties=dict(ft=level)))
    if minor:
        features.append(dict(geometry=MultiLineString(minor), properties={}))
    if not features:
        return None
    layer = [dict(name="contours", features=features)]
    return compress(mapbox_vector_tile.encode(layer, default_options=dict(extents=EXTENT)), 9, mtime=0)


def smooth(grid):
    return sum(np.roll(np.roll(grid, i, 0), j, 1) for i in (-1, 0, 1) for j in (-1, 0, 1)) / 9


def build_block(job):
    block, rasters, near_wkb = job
    near = shapely.from_wkb(near_wkb)
    prepare(near)
    wanted = lambda t: near.intersects(box(*mercantile.bounds(t)))
    grid = block_elevation(mercantile.Tile(*block), rasters)
    dem, contours = [], []
    x0, y0, z0 = block
    level = grid[PAD:-PAD, PAD:-PAD]
    for zoom in range(MAX, z0 - 1, -1):
        side = 2 ** (zoom - z0)
        for i in range(side):
            for j in range(side):
                tile = mercantile.Tile(x0 * side + i, y0 * side + j, zoom)
                if wanted(tile):
                    part = level[j * SIZE:(j + 1) * SIZE, i * SIZE:(i + 1) * SIZE]
                    dem.append((zxy_to_tileid(tile.z, tile.x, tile.y), dem_tile(part, zoom)))
        level = halve(level)
    # Every second sample of a 3 x 3 average gives smooth lines at trail-browsing zooms.
    feet = halve(smooth(grid) / FOOT)
    for zoom, every in ((12, 100), (10, 500)):
        side = 2 ** (zoom - z0)
        span = 2 ** (MAX - zoom) * SIZE // 2
        skip = 1 if zoom == 12 else 2
        samples = halve(feet) if skip == 2 else feet
        pad, width = PAD // 2 // skip, span // skip
        for i in range(side):
            for j in range(side):
                tile = mercantile.Tile(x0 * side + i, y0 * side + j, zoom)
                if not wanted(tile):
                    continue
                part = samples[j * width:(j + 1) * width + 2 * pad, i * width:(i + 1) * width + 2 * pad]
                if pad < 4:
                    part = np.pad(part, 4 - pad, mode="edge")
                data = contour_tile(part, every, 500 if zoom == 12 else 2500, 1.6 if zoom == 12 else 2.4)
                if data:
                    contours.append((zxy_to_tileid(tile.z, tile.x, tile.y), data))
    return block, dem, contours, level


def archives(out, kind, tiles, tile_type, compression, layers=None):
    """Tiles in id order, cut into archives by size. Returns [file, first tile id, last tile id]."""
    listed, batch, size = [], [], 0

    def save():
        name = f"{kind}-{len(listed)}.pmtiles"
        with write(out / name) as writer:
            for tile_id, data in batch:
                writer.write_tile(tile_id, data)
            writer.finalize(dict(tile_type=tile_type, tile_compression=compression,
                                 min_lon_e7=int(FRAME[0] * 1e7), min_lat_e7=int(FRAME[1] * 1e7),
                                 max_lon_e7=int(FRAME[2] * 1e7), max_lat_e7=int(FRAME[3] * 1e7)),
                            dict(vector_layers=layers) if layers else {})
        if (out / name).stat().st_size > 4 * 1024 ** 2:
            raise ValueError("Archive exceeds 4 MiB")
        listed.append([name, batch[0][0], batch[-1][0]])

    for tile_id, data in sorted(tiles):
        if batch and size + len(data) > ARCHIVE_LIMIT:
            save()
            batch, size = [], 0
        batch.append((tile_id, data))
        size += len(data)
    save()
    return listed


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--inputs", type=Path, default=Path(".inputs"))
    parser.add_argument("--out", type=Path, default=Path("public/topo"))
    parser.add_argument("--box", help="west,south,east,north to build a small area")
    parser.add_argument("--workers", type=int, default=6)
    args = parser.parse_args()
    california, outside = outlines(args.inputs / "state.zip")
    area = california
    if args.box:
        area = california.intersection(box(*map(float, args.box.split(","))))
    near = area.buffer(MARGIN)
    prepare(near)
    rasters = sorted(str(p) for p in (args.inputs / "rasters").glob("USGS_1_*.tif"))
    blocks = [t for t in mercantile.tiles(*near.bounds, 8) if near.intersects(box(*mercantile.bounds(t)))]
    dem, contours, coarse = [], [], {}
    with ProcessPoolExecutor(args.workers) as pool:
        jobs = [(tuple(t), rasters, shapely.to_wkb(near)) for t in blocks]
        for done, (block, tiles, lines, reduced) in enumerate(pool.map(build_block, jobs), 1):
            dem += tiles
            contours += lines
            coarse[block[:2]] = reduced
            print(f"{done}/{len(blocks)} blocks, {sum(len(d) for _, d in dem) / 1e6:.0f} MB elevation,"
                  f" {sum(len(d) for _, d in contours) / 1e6:.0f} MB contours", flush=True)
    for tile in mercantile.tiles(*near.bounds, MIN):
        parts = [[coarse.get((tile.x * 2 + i, tile.y * 2 + j)) for i in (0, 1)] for j in (0, 1)]
        if any(p is not None for row in parts for p in row):
            blank = np.zeros((SIZE // 2, SIZE // 2), "float32")
            grid = np.block([[blank if p is None else p for p in row] for row in parts])
            dem.append((zxy_to_tileid(tile.z, tile.x, tile.y), dem_tile(grid, MIN)))
    staging = args.out.with_name(args.out.name + ".partial")
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir(parents=True)
    # Past the state's edge every tile is the same flat one.
    (staging / "flat.webp").write_bytes(dem_tile(np.zeros((SIZE, SIZE), "float32"), MAX))
    manifest = dict(
        version=1,
        source="USGS 3D Elevation Program 1 arc-second DEM",
        dem=dict(min=MIN, max=MAX, archives=archives(staging, "dem", dem, TileType.WEBP, Compression.NONE)),
        contours=dict(min=10, max=12, archives=archives(staging, "contours", contours, TileType.MVT, Compression.GZIP,
                                                        [dict(id="contours", fields=dict(ft="Number"))])),
        outside=json.loads(shapely.to_geojson(outside)),
    )
    (staging / "topo.json").write_text(json.dumps(manifest, separators=(",", ":")), "utf8")
    digest = hashlib.sha256()
    for path in sorted(staging.iterdir()):
        digest.update(path.name.encode() + hashlib.sha256(path.read_bytes()).digest())
    (staging / "version.txt").write_text(digest.hexdigest()[:12], "utf8")
    shutil.rmtree(args.out, ignore_errors=True)
    staging.rename(args.out)
    print("Topographic base", digest.hexdigest()[:12], len(dem), "elevation tiles,", len(contours), "contour tiles,",
          round(sum(p.stat().st_size for p in args.out.iterdir()) / 1e6), "MB in", len(list(args.out.iterdir())), "files")


if __name__ == "__main__":
    main()
