"""Rules that keep roads, sidewalks, placeholder names and stubs out of the trail catalog.

The thresholds were checked against the December 2026 California catalog. "Which entries count
as trails" in DEVELOPMENT.md gives the measured precision of each rule.
"""
from collections import defaultdict
import re

import numpy as np
import shapely
from shapely import STRtree
from shapely.ops import nearest_points

from .geometry import fold

# Roads carry motor vehicles unless a tag closes them to the public.
ROADS = {"motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary",
         "secondary_link", "tertiary", "tertiary_link", "residential", "unclassified", "living_street",
         "road", "busway", "service"}
OPEN = {"yes", "permissive", "designated", "destination", "public"}
RESTRICTED = {"no", "private", "permit", "official", "agricultural", "forestry", "emergency", "military",
              "discouraged", "delivery"}
FOOT = {"yes", "designated", "permissive"}
PATHS = {"path", "footway", "bridleway", "steps", "cycleway", "pedestrian", "track"}
# Footways that belong to a street rather than to a trail.
STREET_FOOTWAYS = {"sidewalk", "crossing", "access_aisle", "traffic_island", "link"}

# A USGS feature is a road when this share of it lies within ROAD_DISTANCE of a road and
# farther than PATH_DISTANCE from any mapped path.
ROAD_DISTANCE = 10
PATH_DISTANCE = 4
ROAD_SHARE = .75
# A named path is a sidewalk when this share of it lies within STREET_DISTANCE of a road with
# the same name.
STREET_DISTANCE = 25
STREET_SHARE = .75
# A signed route is a road walk when this share of its ways are roads or sidewalks.
ROUTE_ROAD_SHARE = .5
# Entries with the same name join when they touch, or when one mapped way passes within
# PATH_DISTANCE of both sides of a gap up to BRIDGE meters wide.
TOUCH = 1
BRIDGE = 50
# A same-named entry that lies this close along nearly all its length duplicates the other.
DUPLICATE = 25
DUPLICATE_SHARE = .95
# Entries shorter than this after joining are dropped.
MIN_LENGTH = 100
SAMPLE = 10


def motor_access(tags):
    for key in ("motor_vehicle", "motorcar", "vehicle", "access"):
        if key in tags:
            return tags[key]
    return None


def motor_road(tags):
    """True for a way open to motor vehicles. Private roads and driveways count as roads.

    A road closed to vehicles and open to walkers, such as a gated fire road, does not.
    """
    value = motor_access(tags)
    closed = value == "no" or (value in RESTRICTED and tags.get("foot") in FOOT)
    if tags.get("highway") in ROADS:
        return not closed
    if tags.get("highway") == "track":
        return not closed and value in OPEN
    return False


def street_way(tags):
    return tags.get("footway") in STREET_FOOTWAYS


def path_way(tags):
    return tags.get("highway") in PATHS and not street_way(tags) and not motor_road(tags)


def trail_way(tags):
    """True for a way that can stand on its own as a trail when it has a name."""
    highway = tags.get("highway")
    if street_way(tags) or tags.get("area") == "yes" or tags.get("indoor") not in (None, "no"):
        return False
    if highway in {"path", "footway", "bridleway"}:
        return True
    return highway == "track" and tags.get("foot") == "designated" and not motor_road(tags)


SUFFIXES = {"st": "street", "ave": "avenue", "av": "avenue", "rd": "road", "dr": "drive", "blvd": "boulevard",
            "ln": "lane", "ct": "court", "pl": "place", "hwy": "highway", "pkwy": "parkway", "cir": "circle",
            "ter": "terrace", "trl": "trail", "n": "north", "s": "south", "e": "east", "w": "west"}
TRAIL_WORDS = {"trail", "trails"}


def street_key(name):
    return " ".join(SUFFIXES.get(word, word) for word in fold(name).split())


PLACEHOLDER = re.compile(r"\b(unnamed|unknown|no name|queue|driveway|crosswalk|sidewalk)\b")
GENERIC = {"trail", "trails", "path", "paths", "footpath", "walkway", "walk", "pathway", "bike path",
           "bike trail", "bikeway", "bike route", "connector", "connector trail", "spur", "spur trail",
           "access", "access trail", "ramp", "stairs", "steps", "fire road", "service road", "road", "track",
           "use trail", "social trail", "shortcut", "cutoff", "multi use path", "multi use trail", "handicap ramp",
           "ada ramp", "bridge", "footbridge", "boardwalk", "promenade", "parking", "parking lot"}


def meaningful(name):
    """False for placeholder, infrastructure and code names such as "Bike Path" or "4479D"."""
    key = street_key(name or "")
    return (bool(key) and key not in GENERIC and not PLACEHOLDER.search(key)
            and bool(re.search(r"[^\W\d_]{3}", fold(name))))


def points(geom):
    parts = [part for part in shapely.get_parts(geom) if part.length]
    if not parts:
        return np.empty(0, dtype=object)
    return np.concatenate([shapely.line_interpolate_point(
        part, np.linspace(0, part.length, max(1, int(part.length // SAMPLE)) + 1)) for part in parts])


class Network:
    """Roads and paths from the same OpenStreetMap extract, in the catalog projection."""

    def __init__(self, roads, names, paths):
        self.roads = np.asarray(roads, dtype=object)
        self.paths = np.asarray(paths, dtype=object)
        self.road_tree = STRtree(self.roads)
        self.path_tree = STRtree(self.paths)
        self.named = defaultdict(list)
        for i, name in enumerate(names):
            if name:
                self.named[street_key(name)].append(i)
        self.streets = {}

    def road_share(self, geom):
        """Share of a line that runs along a road and not along a mapped path."""
        sample = points(geom)
        if not len(sample):
            return 0.
        on_road = np.zeros(len(sample), bool)
        on_road[self.road_tree.query(sample, predicate="dwithin", distance=ROAD_DISTANCE)[0]] = True
        on_path = np.zeros(len(sample), bool)
        on_path[self.path_tree.query(sample, predicate="dwithin", distance=PATH_DISTANCE)[0]] = True
        return float((on_road & ~on_path).mean())

    def street_share(self, name, geom):
        """Share of a line beside a road with the same name. Names ending in "Trail" are exempt."""
        key = street_key(name)
        if not key or key.split()[-1] in TRAIL_WORDS or key not in self.named:
            return 0.
        if key not in self.streets:
            self.streets[key] = STRtree(self.roads[self.named[key]])
        sample = points(geom)
        if not len(sample):
            return 0.
        beside = np.zeros(len(sample), bool)
        beside[self.streets[key].query(sample, predicate="dwithin", distance=STREET_DISTANCE)[0]] = True
        return float(beside.mean())

    def street(self, name, geom):
        return self.street_share(name, geom) >= STREET_SHARE

    def road(self, geom):
        return self.road_share(geom) >= ROAD_SHARE

    def bridged(self, a, b):
        """True when a single mapped road or path passes close to both sides of the gap."""
        ends = nearest_points(a, b)
        near = [{("road", i) for i in self.road_tree.query(p, predicate="dwithin", distance=PATH_DISTANCE)}
                | {("path", i) for i in self.path_tree.query(p, predicate="dwithin", distance=PATH_DISTANCE)}
                for p in ends]
        return bool(near[0] & near[1])


def route_is_road(lengths, kinds):
    """True when roads and sidewalks make up ROUTE_ROAD_SHARE of a signed route's ways."""
    total = sum(lengths.values())
    road = sum(length for key, length in lengths.items() if kinds.get(key))
    return total > 0 and road >= ROUTE_ROAD_SHARE * total


def covered(geom, other, distance=DUPLICATE):
    """Share of a line within the distance of another, sampled every SAMPLE meters."""
    sample = points(geom)
    return float(shapely.dwithin(sample, other, distance).mean()) if len(sample) else 1.


def join(rows, network=None):
    """Merge entries that share a name and touch, or whose gap a mapped way bridges.

    Signed routes and reviewed assemblies keep their own geometry. An entry that runs within
    DUPLICATE meters of a longer one along nearly all its length adds its sources but not its line.
    """
    groups = defaultdict(list)
    for i, row in enumerate(rows):
        if not row["id"].startswith("osm-r-") and not row.get("reviewed"):
            groups[fold(row["name"])].append(i)
    parent = list(range(len(rows)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for members in groups.values():
        if len(members) < 2:
            continue
        geoms = [rows[i]["geom"] for i in members]
        tree = STRtree(geoms)
        for a, b in zip(*tree.query(geoms, predicate="dwithin", distance=BRIDGE)):
            if a >= b or find(members[a]) == find(members[b]):
                continue
            ga, gb = geoms[a], geoms[b]
            if (ga.distance(gb) <= TOUCH or (network is not None and network.bridged(ga, gb))
                    or max(covered(ga, gb), covered(gb, ga)) >= DUPLICATE_SHARE):
                parent[find(members[a])] = find(members[b])
    clusters = defaultdict(list)
    for i in range(len(rows)):
        clusters[find(i)].append(i)
    result = []
    for indices in clusters.values():
        if len(indices) == 1:
            result.append(rows[indices[0]])
            continue
        ordered = sorted((rows[i] for i in indices), key=lambda row: (-row["geom"].length, row["id"]))
        first = ordered[0]
        parts, members, aliases = [first["geom"]], dict(first["members"]), set(first.get("aliases", ()))
        tree = STRtree([row["geom"] for row in ordered])
        for k, row in enumerate(ordered[1:], 1):
            # Compare with the longer pieces nearby, whether or not their lines were kept.
            near = [ordered[j]["geom"] for j in tree.query(row["geom"], predicate="dwithin", distance=DUPLICATE)
                    if j < k]
            line = shapely.union_all(near) if near else None
            share = covered(row["geom"], line) if near else 0.
            if share < DUPLICATE_SHARE:
                parts.append(row["geom"] if share < .5 else row["geom"].difference(line.buffer(DUPLICATE)))
            for key, length in row["members"].items():
                members.setdefault(key, length)
            aliases.update(row.get("aliases", ()))
            if fold(row["name"]) == fold(first["name"]) and row["name"] != first["name"]:
                aliases.add(row["name"])
        geom = shapely.line_merge(shapely.union_all([p for g in parts for p in shapely.get_parts(g)
                                                      if p.geom_type == "LineString" and p.length]))
        merged = dict(first, members=members, geom=geom, aliases=sorted(aliases - {first["name"], ""}))
        merged["fragments"] = set(first.get("fragments", ())) | {
            key for row in ordered for key in ([row["id"]] if row["id"] in row["members"] else [])}
        result.append(merged)
    return fold_into_routes(result)


def fold_into_routes(rows):
    """Fold an entry into a signed route of the same name that runs along nearly all of it.

    The route keeps its geometry and gains the entry's sources, so the entry's links follow it.
    """
    routes = defaultdict(list)
    for row in rows:
        if row["id"].startswith("osm-r-"):
            routes[fold(row["name"])].append(row)
    result = []
    for row in rows:
        candidates = [] if row["id"].startswith("osm-r-") or row.get("reviewed") else routes.get(fold(row["name"]), [])
        route = max(candidates, key=lambda route: covered(row["geom"], route["geom"]), default=None)
        if route is None or covered(row["geom"], route["geom"]) < DUPLICATE_SHARE:
            result.append(row)
            continue
        for key, length in row["members"].items():
            route["members"].setdefault(key, length)
        route["aliases"] = sorted(set(route.get("aliases", ())) | set(row.get("aliases", ())) - {route["name"]})
    return result


def usgs_trail(feature, network=None):
    """True for a named USGS land trail open to hikers that is not a road or sidewalk."""
    if feature.trailtype not in (None, "Terra Trail") or hiker(feature) is False:
        return False
    if not meaningful(feature.name):
        return False
    return network is None or not (network.road(feature.geometry) or network.street(feature.name, feature.geometry))


def hiker(feature):
    """True, False or None for the USGS hiker and pedestrian flag, which uses Y, Yes and N."""
    value = feature.hikerpedes
    return True if value in ("Y", "Yes") else False if value == "N" else None


def trim(rows):
    """Drop entries too short to be a hike once same-named pieces have joined."""
    return [row for row in rows if row.get("reviewed") or row["geom"].length >= MIN_LENGTH]
