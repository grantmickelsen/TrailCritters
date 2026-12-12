"""Enrich the sample terrain pack with the same LANDFIRE layers used on demand."""
import base64
import argparse
import gzip
import json
import math
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
import numpy as np
import geopandas as gp
from shapely.geometry import box
from rasterio.io import MemoryFile
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry


def planes_for(bounds, size):
    planes = []
    with requests.Session() as session:
        session.mount("https://", HTTPAdapter(max_retries=Retry(
            total=3, backoff_factor=1, status_forcelist=[429, 500, 502, 503, 504])))
        for layer in ("EVT", "EVC", "EVH"):
            url = ("https://lfps.usgs.gov/arcgis/rest/services/Landfire_LF2025/"
                   f"LF2025_{layer}_CONUS/ImageServer/exportImage")
            response = session.get(url, params=dict(
                bbox=",".join(map(str, bounds)), bboxSR=4326, imageSR=4326,
                size=f"{size},{size}", format="tiff", pixelType="S16", adjustAspectRatio="false",
                interpolation="RSP_NearestNeighbor", f="image"), timeout=35)
            response.raise_for_status()
            with MemoryFile(response.content) as file, file.open() as src:
                if src.shape != (size, size) or src.dtypes != ("int16",):
                    raise ValueError(f"Invalid {layer} tile for {bounds}")
                planes.append(src.read(1).astype("<i2"))
    return np.stack(planes)


def vegetation(item):
    key, grid = item
    grid["flora"] = base64.b64encode(planes_for(grid["bounds"], 128).tobytes()).decode("ascii")
    print(key, flush=True)


def sample():
    release = json.loads(Path("public/data/current.json").read_text())["release"]
    if not release.startswith("sample-"):
        raise ValueError("Only the sample release has a single terrain pack")
    pack = Path("public/terrain") / release / "0.bin"
    grids = json.loads(gzip.decompress(pack.read_bytes()))
    with ThreadPoolExecutor(max_workers=3) as pool:
        list(pool.map(vegetation, grids.items()))
    data = json.dumps(grids, separators=(",", ":")).encode()
    pack.write_bytes(gzip.compress(data, compresslevel=7, mtime=0))


def california():
    # Hosting the exports alongside the map avoids third-party browser restrictions.
    state = gp.read_file(".inputs/state.zip", where="STATEFP='06'").to_crs(4326).geometry.iloc[0]
    folder = Path("public/vegetation/lf2025")
    folder.mkdir(parents=True, exist_ok=True)
    w, s, e, n = state.bounds
    def bake(origin):
        x, y = origin
        children = [(i, j, folder / f"{2*x+i}_{2*y+j}.bin") for i in range(2) for j in range(2)
                    if state.intersects(box(x+i/2, y+j/2, x+(i+1)/2, y+(j+1)/2))]
        if not children or all(path.exists() for _, _, path in children):
            return
        planes = planes_for([x, y, x+1, y+1], 1024)
        for i, j, path in children:
            north = (1-j)*512
            data = planes[:, north:north+512, i*512:(i+1)*512]
            temp = path.with_suffix(".tmp")
            temp.write_bytes(gzip.compress(data.tobytes(), compresslevel=5, mtime=0))
            temp.replace(path)
        print(x, y, flush=True)
    origins = [(x,y) for x in range(math.floor(w), math.ceil(e))
               for y in range(math.floor(s), math.ceil(n))]
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(bake, origins))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--california", action="store_true")
    california() if parser.parse_args().california else sample()
