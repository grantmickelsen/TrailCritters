"""Use the same pinned California PBF for public park boundaries."""
from pathlib import Path

import geopandas as gp
import osmium
import shapely


def extract(pbf, destination):
    tags = osmium.filter.TagFilter(("boundary","national_park"),("boundary","protected_area"),
                                   ("leisure","park"),("leisure","nature_reserve"))
    processor = (osmium.FileProcessor(str(pbf)).with_areas(tags)
                 .with_filter(osmium.filter.EntityFilter(osmium.osm.AREA))
                 .with_filter(tags).with_filter(osmium.filter.KeyFilter("name")))
    factory = osmium.geom.WKBFactory()
    areas = []
    for area in processor:
        if area.tags.get("access") in ("no","private"):
            continue
        name = area.tags.get("name:en") or area.tags["name"]
        if not name.strip():
            continue
        boundary = area.tags.get("boundary")
        if boundary == "protected_area" and not any(
                word in name.casefold() for word in ("park","reserve","preserve","monument","refuge")):
            continue
        try:
            geom = shapely.from_wkb(factory.create_multipolygon(area))
        except RuntimeError:
            continue
        if not geom.is_valid:
            geom = shapely.make_valid(geom)
        if geom.area:
            areas.append({"name":name, "geometry":geom})
    if not areas:
        raise ValueError("No park polygons in input")
    print(len(areas),"park boundaries",flush=True)
    gp.GeoDataFrame(areas,crs=4326).to_file(destination,driver="GPKG",layer="parks",index=False)


if __name__=="__main__":
    root=Path(".inputs")
    extract(next(root.glob("*.osm.pbf")), root/"parks.gpkg")
