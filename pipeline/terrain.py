"""Sample native rasters by block, then join public trail attributes by stable ID."""
from collections import Counter
import json
from pathlib import Path

import numpy as np
import rasterio
from rasterio.windows import Window
import shapely

from .geometry import unproject
from .rasters import tile_url
from .sources import COVER


def coordinates(lines):
    """Densify in California Albers without repeatedly walking the line from the start."""
    paths = []
    for line in lines:
        vertices = shapely.get_coordinates(line)
        chainage = np.r_[0, np.cumsum(np.hypot(*np.diff(vertices, axis=0).T))]
        offsets = np.r_[np.arange(0, chainage[-1], 30), chainage[-1]]
        paths.append(np.stack([np.interp(offsets, chainage, axis) for axis in vertices.T], axis=1))
    return np.concatenate(paths)


def sample_points(trails):
    sections = []
    spans = {}
    start = 0
    for row in trails:
        points = coordinates(shapely.get_parts(row["geom"]))
        end = start + len(points)
        spans[row["id"]] = (start,end)
        sections.append(points)
        start = end
    points = np.concatenate(sections)
    lng,lat = unproject(*points.T)
    return np.column_stack([lng,lat]),spans


def read_blocks(src, points):
    # A 10 m WorldCover tile contains 1.3 billion pixels. Read each needed block once.
    x,y = (~src.transform) * (points[:,0],points[:,1])
    col,row = np.floor(x).astype(int),np.floor(y).astype(int)
    height,width = src.block_shapes[0]
    across = (src.width + width - 1)//width
    codes = (row//height)*across + col//width
    order = np.argsort(codes)
    offsets = np.flatnonzero(np.diff(codes[order]))+1
    result = np.full(len(points),np.nan,dtype=np.float32)
    for batch in np.split(order,offsets):
        if not len(batch):
            continue
        j,i = divmod(codes[batch[0]],across)
        top,left = j*height,i*width
        if left<0 or top<0 or left>=src.width or top>=src.height:
            raise ValueError("Outside raster extent")
        block = src.read(1,window=Window(left,top,width,height),masked=True)
        values = block[row[batch]-top,col[batch]-left]
        result[batch] = values.astype(np.float32).filled(np.nan)
    return result


def sample_grid(root,points,step,pins,allow_partial=False):
    origin = np.floor(points/step).astype(int)*step
    codes = origin[:,0]*1000+origin[:,1]
    output = np.full(len(points),np.nan,dtype=np.float32)
    order = np.argsort(codes)
    for batch in np.split(order,np.flatnonzero(np.diff(codes[order]))+1):
        name = tile_url(*origin[batch[0]],step).split("/")[-1]
        if allow_partial and name not in pins:
            continue
        if name not in pins:
            raise ValueError("Missing raster "+name)
        with rasterio.open(root/name) as src:
            if src.crs.to_epsg() not in (4326,4269):
                raise ValueError("Expected a geographic tile")
            output[batch] = read_blocks(src,points[batch])
    return output


def terrain(rows,root,allow_partial=False):
    from .build import digest
    from .geometry import ascent
    pins = json.loads((root/"checksums.json").read_bytes())
    for name,expected in pins.items():
        if digest(root/name)!=expected:
            raise ValueError("Checksum mismatch for "+name)
    points,spans = sample_points(rows)
    elevations = sample_grid(root,points,1,pins,allow_partial)
    habitat = sample_grid(root,points,3,pins,allow_partial)
    for row in rows:
        start,end = spans[row["id"]]
        z = elevations[start:end]
        if np.isfinite(z).all():
            row["gain_m"],row["difficulty"] = ascent(row["geom"],z.tolist())
        values = habitat[start:end]
        if np.isfinite(values).all():
            hits = Counter(COVER[x] for x in values if x in COVER)
            row["habitats"] = [name for name,count in hits.most_common(3) if count >= hits.total()*.1]
    return pins
