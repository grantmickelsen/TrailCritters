"""Reviewed route assemblies tied to the source features that establish them."""
from statistics import median

import numpy as np
import shapely
from shapely.geometry import LineString, Point
from shapely.ops import substring

from .geometry import lines, project, unproject

LLAGAS = "osm-w-37354393"
MAYFAIR_CONNECTOR = "osm-w-185551461"
TULARE = "usgs-0022fda2-9d99-4fb3-a4a5-116436bb44be"
TULARE_NAME = "Tulare Basin Explorer Trail"
TULARE_DATASET = "{66F69A7E-3686-4933-9736-362443195EA3}"
MIST, JMT = "osm-r-6451906", "osm-r-1244828"
MIST_BYPASS = "osm-w-1358501685"
YOSEMITE = "hike-happy-isles-nevada-fall"
YOSEMITE_SOURCE = "https://www.nps.gov/yose/planyourvisit/vernalnevadatrail.htm"


def reviewed_connector(ways):
    if LLAGAS not in ways or MAYFAIR_CONNECTOR not in ways:
        return {}
    _, loop, _ = ways[LLAGAS]
    _, link, _ = ways[MAYFAIR_CONNECTOR]
    # Follow the source way only between the two exact mapped junctions.
    vertices = list(link.coords)
    ends = [loop.coords[0], loop.coords[-1]]
    if ends[0] != ends[1] and all(vertices.count(end) == 1 for end in ends):
        start, end = sorted(vertices.index(point) for point in ends)
        span = LineString(vertices[start:end+1])
        if span.length <= 10:
            return {LLAGAS: {MAYFAIR_CONNECTOR: span}}
    return {}


def refuge_route(features):
    members = {"usgs-" + r.permanenti: r.geometry for r in features
               if r.name == TULARE_NAME and r.sourceda_1 == TULARE_DATASET and r.hikerpedes == "Y"}
    if TULARE not in members or len(members) < 2:
        return ()
    # This reviewed FWS inventory has a single connected network of named
    # features, including the spurs. A gap does not establish membership.
    vertices = [set(map(tuple, shapely.get_coordinates(geom))) for geom in members.values()]
    remaining, pending = set(range(1, len(vertices))), [0]
    while pending:
        part = vertices[pending.pop()]
        neighbors = {i for i in remaining if not part.isdisjoint(vertices[i])}
        remaining.difference_update(neighbors)
        pending.extend(neighbors)
    return [(TULARE, TULARE_NAME, members)] if not remaining else ()


def to_geo(line):
    return [[round(x, 7), round(y, 7)] for x, y in (unproject(*point) for point in line.coords)]


def yosemite(rows, ways, dem):
    by_id = {row["id"]: row for row in rows if row["id"] in (MIST, JMT)}
    if len(by_id) != 2 or MIST_BYPASS not in by_id[MIST]["members"] or MIST_BYPASS not in ways:
        return
    # The named Mist Trail includes a short alternate near Nevada Fall. The
    # reviewed itinerary follows the main way through that fork.
    mist = shapely.line_merge(by_id[MIST]["geom"].difference(ways[MIST_BYPASS][1]))
    jmt = shapely.line_merge(by_id[JMT]["geom"])
    if mist.geom_type != "LineString" or jmt.geom_type != "LineString":
        return
    start = Point(project(-119.5577795, 37.7328208))
    ends = [Point(mist.coords[0]), Point(mist.coords[-1])]
    if ends[1].distance(start) < ends[0].distance(start):
        mist = mist.reverse()
        ends.reverse()
    if (ends[0].distance(start) > 20 or ends[1].distance(Point(project(-119.5303823, 37.7261368))) > 20
            or any(jmt.distance(end) > 0.001 for end in ends)):
        return
    local_jmt = substring(jmt, *(jmt.project(end) for end in ends))
    shared = shapely.line_merge(shapely.union_all(lines(mist.intersection(local_jmt))))
    if shared.geom_type != "LineString" or shared.length < 500:
        return
    # Require exactly a common approach and two branches between common
    # junctions. A nearby or additional intersection requires review.
    if Point(shared.coords[-1]).distance(ends[0]) < Point(shared.coords[0]).distance(ends[0]):
        shared = shared.reverse()
    fork = Point(shared.coords[-1])
    if (Point(shared.coords[0]).distance(ends[0]) > 0.001
            or abs(mist.project(fork) - shared.length) > 0.001
            or abs(local_jmt.project(fork) - shared.length) > 0.001):
        return
    segments = {
        "shared": shared,
        "mist": substring(mist, mist.project(fork), mist.length),
        "muir": substring(local_jmt, local_jmt.project(fork), local_jmt.length),
    }
    if segments["mist"].geom_type != "LineString" or segments["muir"].geom_type != "LineString":
        return
    shared_coords, mist_coords, muir_coords = (to_geo(line) for line in segments.values())
    if not (min(len(mist_coords), len(muir_coords)) >= 2
            and shared_coords[-1] == mist_coords[0] == muir_coords[0]
            and mist_coords[-1] == muir_coords[-1]):
        return

    def option(key, title, steps):
        # Signed segment IDs preserve the actual walking order and repeat the
        # approach in the loop. Display geometry can reuse a segment once.
        coords = []
        for step in steps:
            segment = segments[step.lstrip("-")]
            coords.extend(list((segment.reverse() if step.startswith("-") else segment).coords)[bool(coords):])
        path = LineString(coords)
        distances = np.linspace(0, path.length, max(2, 1 + int(np.ceil(path.length / 30))))
        points = shapely.get_coordinates(shapely.line_interpolate_point(path, distances))
        z = dem.read_many(points)
        profile, gain = [], None
        if np.isfinite(z).all():
            smoothed = [z[0], *(median(z[i-1:i+2]) for i in range(1, len(z)-1)), z[-1]]
            gain = round(float(sum(max(0, b-a) for a, b in zip(smoothed, smoothed[1:]))), 1)
            profile = [round(float(v), 1) for v in np.interp(np.linspace(0, path.length, 96), distances, smoothed)]
        return dict(id=key, title=title, steps=steps, length_m=round(path.length, 1),
                    gain_m=gain, profile=profile)

    hike = dict(id=YOSEMITE, title="Nevada Fall from Happy Isles", source=YOSEMITE_SOURCE,
                bounds=list(shapely.union_all([LineString(c) for c in (shared_coords, mist_coords, muir_coords)]).bounds),
                segments={
                    "shared": dict(line=shared_coords, feature="Vernal Fall Footbridge"),
                    "mist": dict(line=mist_coords, feature="Vernal Fall stairs"),
                    "muir": dict(line=muir_coords, feature="Clark Point"),
                }, options=[
                    option("mist", "Via Mist Trail", ["shared", "mist"]),
                    option("muir", "Via John Muir Trail", ["shared", "muir"]),
                    option("loop", "Mist and John Muir loop", ["shared", "mist", "-muir", "-shared"]),
                ])
    for row in by_id.values():
        row["hike"] = hike
        row["hike_geometry"] = segments
