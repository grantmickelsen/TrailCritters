"""Refresh the small, redistributable route fixture from the verified California preview.

Run as python -m tools.sample_routes. Regular sample builds use the checked-in
snapshot so they do not require the statewide inputs.
"""
import json
from pathlib import Path

import geopandas as gp
import shapely
from shapely.geometry import MultiLineString

from pipeline.build import digest, encode
from pipeline.geometry import project
from pipeline.terrain import terrain

# Stable sample IDs in order. Select by identity, never by approximate name or
# nearest point (California has many different trails with the same name).
SELECTION = [
    ["osm-r-6451906"],
    ["osm-w-10254069"],
    ["osm-r-19001647"],
    ["osm-r-16675729"],
    ["osm-w-27030041"],
    ["osm-w-28917857"],
    ["osm-w-27649864"],
    ["osm-r-16865193"],
    [],  # Beach Trail consists of six USGS segments, including two deduplicated in the preview.
    ["osm-w-227895209", "osm-w-227895210"],
    ["osm-w-252387786"],
    ["osm-w-32683763"],
    ["usgs-6711c18f-998c-43b3-aa73-3157d8df69a1", "usgs-bc9899fe-5aa5-490f-9bef-26c233e223a8"],
    ["osm-r-6125620"],
    ["osm-r-19027186"],
    ["osm-w-10377504"],
]


def beach_trail(meta):
    path = Path(".inputs/usgs.zip")
    if digest(path) != meta["inputs"][path.name]:
        raise ValueError("Unexpected USGS snapshot")
    frame = gp.read_file(path, bbox=(-117.262, 32.913, -117.250, 32.921)).to_crs(4326)
    parts = frame[(frame.name == "Torrey Pines Park Ttrails - Beach Trail") & (frame.hikerpedes != "N")]
    line = shapely.line_merge(MultiLineString(list(parts.geometry)))
    if len(parts) != 6 or line.geom_type != "LineString":
        raise ValueError("Review Beach Trail connections")
    if line.coords[0][0] < line.coords[-1][0]:
        line = line.reverse()
    return [shapely.get_coordinates(line).round(7).tolist()], sorted("usgs-" + k for k in parts.permanenti)


def extract():
    root = Path("public/data")
    folder = root / json.loads((root / "baseline.json").read_bytes())["release"]
    meta = json.loads((folder / "meta.json").read_bytes())
    index = json.loads((folder / meta["manifest"]).read_bytes())["trail"]
    rows = []
    for i, keys in enumerate(SELECTION):
        paths = []
        for key in keys:
            file = folder / index[key]
            if digest(file) != meta["hashes"][file.name]:
                raise ValueError("Modified trail shard")
            paths.extend(json.loads(file.read_bytes())[key]["lines"])
        if i == 2:
            paths.sort(key=len)  # approach before the Hidden Valley loop
        if i == 8:
            paths, keys = beach_trail(meta)
        if i == 10:
            # Follow the Rubicon from Eagle Point around both shores to the
            # north side of the bay. Stop at an existing vertex, before D.L. Bliss.
            line, = paths
            end = line.index([-120.088595, 38.967329])
            paths = [line[end:][::-1]]
        if i == 13:
            # One continuous Humboldt County section near Punta Gorda.
            section, = [p for p in paths if p[0] == [-124.3631381, 40.2620312]]
            paths = [section]
        geom = shapely.line_merge(MultiLineString(paths), directed=True)
        rows.append(dict(id=f"t-{i}", sources=keys, lines=paths,
                         geom=shapely.transform(geom, project, interleaved=False)))
    terrain(rows, Path(".inputs/rasters"))
    for row in rows:
        del row["geom"]
    snapshot = dict(release=folder.name, routes=rows)
    Path("pipeline/sample_routes.json").write_bytes(encode(snapshot) + b"\n")


if __name__ == "__main__":
    extract()
