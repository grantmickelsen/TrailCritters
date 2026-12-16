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
# A similarly named copy of a signed route may lie this far off it, as the USGS Pacific Crest Trail does.
ROUTE_DUPLICATE = 100
# A joined group with this many dead ends, each ENDS_GAP meters from its other lines, is a network.
NETWORK_ENDS = 5
ENDS_GAP = 60
# Entries shorter than this after joining are dropped, and runs split from a network shorter than
# NETWORK_MIN_LENGTH, since a short connector named only for its park is not a hike of its own.
MIN_LENGTH = 100
NETWORK_MIN_LENGTH = 500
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
    A group that branches into a park's network keeps its trails apart, joining only end to end.
    """
    groups = defaultdict(list)
    for i, row in enumerate(rows):
        if not row["id"].startswith("osm-r-") and not row.get("reviewed"):
            groups[fold(row["name"])].append(i)
    grouped = {i for members in groups.values() for i in members}
    result = [row for i, row in enumerate(rows) if i not in grouped]
    for members in groups.values():
        pieces = [rows[i] for i in members]
        geoms = [row["geom"] for row in pieces]
        for cluster in union(geoms, lambda a, b: same_trail(geoms[a], geoms[b], network)):
            if len(cluster) == 1:
                result.append(pieces[cluster[0]])
                continue
            merged = merge([pieces[i] for i in cluster])
            if len(cluster) > 2 and free_ends(merged["geom"]) >= NETWORK_ENDS:
                result.extend(dict(merge([pieces[cluster[i]] for i in chain]) if len(chain) > 1
                                   else pieces[cluster[chain[0]]], network=True)
                              for chain in chains([geoms[i] for i in cluster], network))
            else:
                result.append(merged)
    return fold_duplicates(fold_into_routes(result))


def union(geoms, linked):
    """Groups of lines, as index lists, that the linked test connects within BRIDGE meters."""
    parent = list(range(len(geoms)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    if len(geoms) > 1:
        for a, b in zip(*STRtree(geoms).query(geoms, predicate="dwithin", distance=BRIDGE)):
            if a < b and find(a) != find(b) and linked(a, b):
                parent[find(a)] = find(b)
    groups = defaultdict(list)
    for i in range(len(geoms)):
        groups[find(i)].append(i)
    return list(groups.values())


def duplicate(a, b):
    return max(covered(a, b), covered(b, a)) >= DUPLICATE_SHARE


def same_trail(a, b, network):
    return (a.distance(b) <= TOUCH or (network is not None and network.bridged(a, b)) or duplicate(a, b))


def free_ends(geom):
    """Dead ends of a line network: ends that meet no other line and lie ENDS_GAP from every other part."""
    parts = [part for part in shapely.get_parts(geom) if part.length and not part.is_ring]
    ends = [(i, shapely.Point(part.coords[k])) for i, part in enumerate(parts) for k in (0, -1)]
    tree = STRtree(parts)
    count = 0
    for i, end in ends:
        near = tree.query(end, predicate="dwithin", distance=ENDS_GAP)
        if all(j == i for j in near) and sum(end.distance(other) <= TOUCH for _, other in ends) == 1:
            count += 1
    return count


def chains(geoms, network):
    """Split a network into runs that join end to end where no third piece of the name meets.

    Copies along the same line count as one piece.
    """
    copies = union(geoms, lambda a, b: duplicate(geoms[a], geoms[b]))
    lines = [max((geoms[i] for i in copy), key=lambda g: g.length) for copy in copies]
    tree = STRtree(lines)

    def end_to_end(a, b):
        ga, gb = lines[a], lines[b]
        pa, pb = nearest_points(ga, gb)
        if pa.distance(pb) > TOUCH and not (network is not None and network.bridged(ga, gb)):
            return False
        if not (ga.boundary.distance(pa) <= TOUCH and gb.boundary.distance(pb) <= TOUCH):
            return False
        meet = set(tree.query(pa, predicate="dwithin", distance=TOUCH)) | set(
            tree.query(pb, predicate="dwithin", distance=TOUCH))
        return meet <= {a, b}

    return [[i for line in run for i in copies[line]] for run in union(lines, end_to_end)]


def merge(pieces):
    """One entry from the pieces of a trail, named and numbered for its longest piece."""
    ordered = sorted(pieces, key=lambda row: (-row["geom"].length, row["id"]))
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
    return merged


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


FILLER = {"trail", "trails", "path", "route", "the", "and", "of", "nst", "nrt", "segment", "section"}
ABBREVIATIONS = {"mtn": "mountain", "mt": "mount", "cyn": "canyon", "crk": "creek", "pk": "peak",
                 "pct": "pacific crest", "jmt": "john muir"}


def name_words(name):
    """The words that tell trails apart, without codes, numbers and words such as "trail"."""
    words = (part for word in fold(name).split() for part in ABBREVIATIONS.get(word, SUFFIXES.get(word, word)).split())
    return frozenset(word for word in words if word not in FILLER and not any(c.isdigit() for c in word))


def similar(a, b):
    """True when one name's words are all in the other, as "NST - Pacific Crest" in "Pacific Crest Trail"."""
    return bool(a) and bool(b) and (a <= b or b <= a)


def alongside(sample, route):
    """Points within DUPLICATE of a route, or within ROUTE_DUPLICATE beside it but not past its ends."""
    distance = shapely.distance(sample, route)
    return (distance <= DUPLICATE) | ((distance <= ROUTE_DUPLICATE) & (shapely.distance(sample, route.boundary) > distance + 1))


def fold_duplicates(rows):
    """Fold an entry into similarly named longer entries or signed routes that run along nearly all of it.

    Together they must cover DUPLICATE_SHARE of it, within DUPLICATE meters or ROUTE_DUPLICATE of a
    route; it folds into the one that covers most. Its
    name stays searchable as an alias and its links follow. Names that share no words, such as
    John Muir Trail and Pacific Crest Trail, stay apart where they overlap.
    """
    geoms = [row["geom"] for row in rows]
    words = [name_words(row["name"]) for row in rows]
    size = [(geom.length, row["id"]) for geom, row in zip(geoms, rows)]
    route = [row["id"].startswith("osm-r-") for row in rows]
    tree = STRtree(geoms)
    into = {}
    for i in sorted(range(len(rows)), key=size.__getitem__):
        if route[i] or rows[i].get("reviewed"):
            continue
        others = [j for j in tree.query(geoms[i], predicate="dwithin", distance=ROUTE_DUPLICATE)
                  if j != i and (route[j] or size[j] > size[i]) and similar(words[i], words[j])]
        sample = points(geoms[i])
        if not others or not len(sample):
            continue
        near = np.array([alongside(sample, geoms[j]) if route[j] else shapely.dwithin(sample, geoms[j], DUPLICATE)
                         for j in others])
        if near.any(axis=0).mean() >= DUPLICATE_SHARE:
            into[i] = others[int(near.sum(axis=1).argmax())]
    for i in sorted(into, key=size.__getitem__):
        j = into[i]
        while j in into:
            j = into[j]
        target, row = rows[j], rows[i]
        for key, length in row["members"].items():
            target["members"].setdefault(key, length)
        target["aliases"] = sorted((set(target.get("aliases", ())) | set(row.get("aliases", ())) | {row["name"]})
                                   - {target["name"], ""})
    return [row for i, row in enumerate(rows) if i not in into]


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
    kept = []
    for row in rows:
        shortest = NETWORK_MIN_LENGTH if row.pop("network", False) else MIN_LENGTH
        if row.get("reviewed") or row["geom"].length >= shortest:
            kept.append(row)
    return kept
