"""Download and sample only 3DEP and WorldCover cells intersecting the catalog."""
import hashlib
import json
from pathlib import Path
import time
from concurrent.futures import ThreadPoolExecutor, as_completed

import numpy as np
import requests
import rasterio
import shapely
from shapely import box

from .geometry import unproject


def tile_url(x,y,step):
    if step==1:
        name=f"n{y+1:02}w{-x:03}"
        return ("https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1/TIFF/current/"
                f"{name}/USGS_1_{name}.tif")
    return ("https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/"
            f"ESA_WorldCover_10m_2021_v200_N{y:02}W{-x:03}_Map.tif")


def source_tiles(rows):
    geographic = shapely.transform([r["geom"] for r in rows], unproject, interleaved=False)
    index = shapely.STRtree(geographic)
    for step in (3,1):
        for x in range(-126,-113,step):
            for y in range(30,43,step):
                if len(index.query(box(x,y,x+step,y+step),predicate="intersects")):
                    yield tile_url(x,y,step)


def download(url,root,pinned):
    dest=root/url.rsplit("/",1)[-1]
    temp=dest.with_suffix(".part")
    for attempt in range(6):
        try:
            if not dest.exists():
                start=temp.stat().st_size if temp.exists() else 0
                headers={"Range":f"bytes={start}-"} if start else {}
                with requests.get(url,headers=headers,stream=True,timeout=(25,120)) as response:
                    if response.status_code == 416 and start:
                        # A complete .part can survive an interruption just before the rename.
                        if response.headers.get("Content-Range") == f"bytes */{start}":
                            with rasterio.open(temp) as src:
                                if not src.crs:
                                    raise ValueError("Missing raster CRS")
                            temp.replace(dest)
                            continue
                        temp.unlink()
                    response.raise_for_status()
                    if response.status_code==206:
                        assert response.headers["Content-Range"].startswith(f"bytes {start}-")
                    else:
                        start=0
                    length=start+int(response.headers["Content-Length"])
                    with temp.open("ab" if start else "wb") as output:
                        for chunk in response.iter_content(1024*256):
                            output.write(chunk)
                    if temp.stat().st_size!=length:
                        raise ValueError("Incomplete download")
                    with rasterio.open(temp) as src:
                        if not src.crs:
                            raise ValueError("Missing raster CRS")
                    temp.replace(dest)
            with dest.open("rb") as f:
                sha=hashlib.file_digest(f,"sha256").hexdigest()
            if dest.name in pinned and pinned[dest.name]!=sha:
                raise ValueError("Pinned checksum mismatch for "+dest.name)
            return dest.name,sha
        except requests.RequestException as exc:
            if attempt==5 or (exc.response is not None and exc.response.status_code==404):
                raise
            time.sleep(2**attempt)


def fetch(rows,root):
    root.mkdir(exist_ok=True,parents=True)
    path=root/"checksums.json"
    pins=json.loads(path.read_bytes()) if path.exists() else {}
    urls=list(source_tiles(rows))
    errors=[]
    with ThreadPoolExecutor(max_workers=10) as pool:
        jobs={pool.submit(download,url,root,pins):url for url in urls}
        for i,future in enumerate(as_completed(jobs),1):
            try:
                name,sha=future.result()
                pins[name]=sha
                pending=path.with_suffix(".tmp")
                pending.write_text(json.dumps(pins,sort_keys=True,indent=2))
                pending.replace(path)
                print(i,len(urls),name,flush=True)
            except Exception as exc:
                errors.append((jobs[future],str(exc)))
                print(errors[-1],flush=True)
    if errors:
        raise RuntimeError(errors)
    return pins
