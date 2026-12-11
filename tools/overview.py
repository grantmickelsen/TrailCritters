"""Bake the initial OpenFreeMap overview so first paint needs no tile fan-out."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import mercantile
import mapbox_vector_tile
import numpy as np
from PIL import Image,ImageDraw,ImageFilter
import requests

size=2304
cache=Path(".inputs")
tiles=list(mercantile.tiles(-132,29,-106,46,6))


def load(tile):
    path=cache/f"ofm-{tile.z}-{tile.x}-{tile.y}.pbf"
    if not path.exists():
        url=requests.get("https://tiles.openfreemap.org/planet",timeout=30).json()["tiles"][0]
        r=requests.get(url.format(z=tile.z,x=tile.x,y=tile.y),timeout=60)
        r.raise_for_status()
        path.write_bytes(r.content)
    return mapbox_vector_tile.decode(path.read_bytes(),default_options={"y_coord_down":True})


def render():
    water=Image.new("L",(size,size))
    parks=Image.new("L",(size,size))
    edges=Image.new("L",(size,size))
    rivers=Image.new("L",(size,size))
    with ThreadPoolExecutor(5) as pool:
        for tile,data in zip(tiles,pool.map(load,tiles)):
            x,y=(tile.x*2-17)*256,(tile.y*2-46)*256
            for layer,target in [("park",parks),("water",water),("boundary",edges),("waterway",rivers)]:
                patch=Image.new("L",(512,512))
                pen=ImageDraw.Draw(patch)
                for item in data.get(layer,{}).get("features",[]):
                    g=item["geometry"]
                    kind=g["type"]
                    if layer=="boundary" and (item["properties"].get("admin_level") not in (2,4) or item["properties"].get("maritime")):
                        continue
                    def coords(ring):
                        return [(round(a/8),round(b/8)) for a,b in ring]
                    shapes=g["coordinates"] if kind.startswith("Multi") else [g["coordinates"]]
                    for part in shapes:
                        if kind.endswith("Polygon"):
                            for i,ring in enumerate(part):
                                pen.polygon(coords(ring),fill=255 if not i else 0)
                        elif kind.endswith("LineString"):
                            pen.line(coords(part),fill=255,width=2 if layer=="boundary" else 1)
                target.paste(patch,(x,y))
    def heights(x,y):
        rgb=np.asarray(Image.open(cache/f"terrain/{x}-{y}.png"),dtype="float32")
        return rgb[:,:,0]*256+rgb[:,:,1]+rgb[:,:,2]/256-32768
    z=np.block([[heights(x,y) for x in range(17,26)] for y in range(46,55)])
    dy,dx=np.gradient(z)
    light=np.clip((dx+dy)/220,-1,1)
    rng=np.random.default_rng(42)
    noise=rng.normal(0,1.8,z.shape).astype("float32")
    coast=np.asarray(water.filter(ImageFilter.GaussianBlur(14)))/255
    for dark in [False,True]:
        def color(rgb):
            return np.array(rgb,dtype="float32")
        base=color([42,60,68] if dark else [240,225,188])
        land=np.clip(z/2400,0,1)[:,:,None]*color([13,16,11] if dark else [-16,-16,-16])+base
        wood=np.asarray(parks)[:,:,None]/255
        land=land*(1-wood*.77)+color([44,83,78] if dark else [162,184,134])*wood*.77
        land+=light[:,:,None]*(22 if dark else 49)
        sea=color([19,36,55] if dark else [133,179,177])+(1-coast[:,:,None])*35
        pixels=np.where(np.asarray(water)[:,:,None]>0,sea,land)
        pixels+=noise[:,:,None]
        img=Image.fromarray(np.clip(pixels,0,255).astype("uint8"))
        for width in (15,7,3):
            fringe=np.asarray(water)-np.asarray(water.filter(ImageFilter.MinFilter(width)))
            inner=np.asarray(water)-np.asarray(water.filter(ImageFilter.MinFilter(width-2)))
            img.paste((200,222,210),mask=Image.fromarray(((fringe-inner)*.32).astype("uint8")))
        img.paste((116,160,156),mask=rivers)
        img.paste((161,152,126) if not dark else (95,109,108),mask=edges)
        img.resize((1600,1600),Image.Resampling.LANCZOS).save("public/art/"+("night" if dark else "day")+".webp",quality=86)


if __name__=="__main__":
    render()
