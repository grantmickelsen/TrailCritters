"""Low-resolution relief aligned to the web Mercator tile grid."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from urllib.request import urlopen

import mercantile
import numpy as np
from PIL import Image

NW = mercantile.ul(17,46,7)
SE = mercantile.ul(26,55,7)
CORNERS = [[NW.lng,NW.lat],[SE.lng,NW.lat],[SE.lng,SE.lat],[NW.lng,SE.lat]]


def shade(z, target):
    dy, dx = np.gradient(z.astype(float))
    light = np.clip((dx+dy)/175, -1, 1)
    rgba = np.empty((*z.shape,4), dtype="uint8")
    rgba[:,:,:3] = np.where((light>0)[:,:,None], [255,248,204], [90,68,38])
    rgba[:,:,3] = np.abs(light)*140
    Image.fromarray(rgba).save(target,quality=82)


def dem_relief(source, target):
    import rasterio
    from rasterio.warp import reproject, Resampling
    from rasterio.transform import from_bounds
    grid = np.zeros((2304,2304),dtype="float32")
    bounds = (*mercantile.xy(*CORNERS[3]),*mercantile.xy(*CORNERS[1]))
    with rasterio.open(source) as dem:
        reproject(rasterio.band(dem,1),grid,dst_crs="EPSG:3857",
                  dst_transform=from_bounds(*bounds,2304,2304),resampling=Resampling.bilinear)
    shade(grid,target)


def example_relief():
    cache = Path(".inputs/terrain")
    cache.mkdir(parents=True, exist_ok=True)
    def load(pair):
        x,y = pair
        dest = cache / f"{x}-{y}.png"
        if not dest.exists():
            url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/7/{x}/{y}.png"
            dest.write_bytes(urlopen(url,timeout=45).read())
        rgb = np.asarray(Image.open(dest),dtype=float)
        return rgb[:,:,0]*256+rgb[:,:,1]+rgb[:,:,2]/256-32768
    with ThreadPoolExecutor(6) as pool:
        tiles = list(pool.map(load, [(x,y) for y in range(46,55) for x in range(17,26)]))
    grid = np.block([tiles[i:i+9] for i in range(0,81,9)])
    shade(np.maximum(grid,0),"public/art/relief.webp")


if __name__ == "__main__":
    example_relief()
