"""Trail identities and measurements in California Albers."""
from collections import defaultdict
import re
import unicodedata

import numpy as np
from pyproj import Transformer
import shapely
from shapely import STRtree, line_merge, union_all, get_parts
from shapely.geometry import LineString, Point, box
from shapely.ops import transform

project = Transformer.from_crs(4326, 3310, always_xy=True).transform
unproject = Transformer.from_crs(3310, 4326, always_xy=True).transform


def fold(name):
    plain = unicodedata.normalize("NFKD", name.casefold())
    return " ".join(re.findall(r"[^\W_]+", "".join(c for c in plain if not unicodedata.combining(c))))


def walkable(tags):
    return (tags.get("foot", tags.get("access")) not in {"no", "private", "prohibited"}
            and tags.get("highway") not in {"construction", "proposed"}
            and not any(tags.get(k) not in (None, "no") for k in ("construction", "proposed")))


def components(ways, nodes=None):
    ends = defaultdict(list)
    for key, (_, line) in ways.items():
        for endpoint in nodes[key] if nodes is not None else (line.coords[0], line.coords[-1]):
            ends[endpoint].append(key)
    unused = set(ways)
    for seed in ways:
        if seed not in unused:
            continue
        stack, members = [seed], {}
        while stack:
            key = stack.pop()
            if key in unused:
                unused.remove(key)
                line = ways[key][1]
                members[key] = line
                for endpoint in nodes[key] if nodes is not None else (line.coords[0], line.coords[-1]):
                    stack.extend(ends.pop(endpoint, []))
        yield members


def lines(geom):
    return [part for part in get_parts(geom) if part.geom_type == "LineString" and part.length]


def catalog(ways, routes, usgs, boundary, *, nodes=None, connectors=None, source_routes=(), numbered_routes=()):
    rows = []
    covered = set()
    connectors = connectors or {}

    def add(identity, name, members, aliases=()):
        clipped = {k: (g if boundary.covers(g) else g.intersection(boundary)) for k, g in members.items() if g.intersects(boundary)}
        lengths = {k: round(g.length, 3) for k, g in clipped.items() if g.length}
        if not lengths or fold(name) in {"","unnamed","unnamed trail","unknown","no name"}:
            return
        geom = line_merge(union_all([p for g in clipped.values() for p in lines(g)]))
        if geom.length:
            rows.append(dict(id=identity, name=" ".join(name.split()), members=lengths,
                             geom=geom, aliases=sorted(set(aliases) - {name, ""})))

    for identity, name, keys, aliases in routes:
        add(identity, name, {k: ways[k][1] for k in keys if k in ways}, aliases)
        covered.update((k, fold(name)) for k in keys)
    groups = defaultdict(dict)
    for k, (name, geom, aliases) in ways.items():
        if name and (k, fold(name)) not in covered:
            groups[fold(name)][k] = name, geom
    for group in groups.values():
        for members in components(group, nodes):
            first = min(members, key=lambda k: int(k.split("-")[-1]))
            aliases = [alias for k in members for alias in ways[k][2]]
            for key in tuple(members):
                for connector, span in connectors.get(key, {}).items():
                    members.setdefault(connector, span)
            add(first, group[first][0], members, aliases)
    source_members = set()
    for identity, name, members in source_routes:
        count = len(rows)
        add(identity, name, members)
        if len(rows) > count:
            rows[-1]["fragments"] = set(rows[-1]["members"])
            rows[-1]["reviewed"] = True
            source_members.update(rows[-1]["fragments"])
    tree = STRtree([r["geom"] for r in rows])
    indexed = len(rows)
    for key, name, geom in sorted(usgs, key=lambda item: item[0]):
        if key in source_members:
            continue
        if not boundary.covers(geom):
            geom = geom.intersection(boundary)
        if not geom.length or not fold(name):
            continue
        if len(rows) - indexed >= 500:
            tree = STRtree([r["geom"] for r in rows])
            indexed = len(rows)
        near = list(tree.query(geom, predicate="dwithin", distance=8))
        if indexed < len(rows):
            from shapely import dwithin
            near.extend(i for i, close in enumerate(dwithin([r['geom'] for r in rows[indexed:]], geom, 8), indexed) if close)
        for i in sorted(near, key=lambda i: rows[i]["id"]):
            other = rows[i]
            if other.get("fragments"):
                continue
            same = fold(name) in {fold(n) for n in [other["name"], *other["aliases"]]}
            if not same:
                continue
            # Trans-state routes can have hundreds of thousands of vertices.
            # Clip the buffer input outside the influence of this candidate.
            from shapely import clip_by_rect
            x, y, u, v = geom.bounds
            local = clip_by_rect(other["geom"], x-9, y-9, u+9, v+9)
            covered = (local.covers(geom) if other["id"].startswith("usgs-") else
                       geom.difference(local.buffer(8, cap_style="flat")).length <= min(3, 0.02 * geom.length))
            if covered:
                other["members"][key] = geom.length
                break
        else:
            add(key, name, {key: geom})
    owners = {key: i for i, row in enumerate(rows) for key in row["members"] if key.startswith("usgs-")}
    combined = set()
    for identity, name, members in numbered_routes:
        indices = {owners[key] for key in members if key in owners}
        if len(indices) < 2 or any(
            not rows[i]["id"].startswith("usgs-") or rows[i].get("fragments")
            or not rows[i]["members"].keys() <= members.keys() for i in indices
        ):
            continue
        count = len(rows)
        add(identity, name, members)
        if len(rows) > count:
            rows[-1]["fragments"] = set(rows[-1]["members"])
            combined.update(indices)
    if combined:
        rows = [row for i, row in enumerate(rows) if i not in combined]
    return rows


def reconcile(rows, prior):
    owners = defaultdict(list)
    sources = {}
    names = []
    for i, row in enumerate(rows):
        sources[row["id"]] = i
        names.append({fold(name) for name in [row["name"], *row.get("aliases", ())]})
        for key in set(row["members"]) | {row["id"]}:
            owners[key].append(i)
    claims = defaultdict(list)
    retired = dict(prior.get("retired", {}))
    redirects = dict(prior.get("redirects", {}))
    reserved = set(prior.get("active", {})) | set(retired) | set(redirects)
    for old_id, old in prior.get("active", {}).items():
        official = old["source"].startswith("osm-r-") and old["source"] in sources
        shared = defaultdict(float)
        for key, length in old["members"].items():
            for i in owners[key]:
                shared[i] += min(length, rows[i]["members"].get(key, 0))
        for i in owners[old["source"]]:
            shared[i] += 0
        if shared:
            # A signed route can share all its ways with another named trail.
            # Keep its public link with the relation while that relation exists.
            old_name = fold(old["name"])
            winner = sources[old["source"]] if official else min(
                shared, key=lambda i: (old_name not in names[i], -shared[i], rows[i]["id"]))
            claims[winner].append((-shared[winner], old_id))
        else:
            retired[old_id] = old["name"]
    active = {}
    for i, row in enumerate(rows):
        source = identity = row["id"]
        if claims[i]:
            preferred = source if row.get("fragments") or source.startswith("osm-r-") else None
            (_, identity), *merged = sorted(claims[i], key=lambda claim: (
                claim[1] != preferred, claim))
            for _, alias in merged:
                redirects[alias] = identity
        else:
            version = 1
            while identity in reserved:
                version += 1
                identity = f"{source}~{version}"
        row["id"] = identity
        reserved.add(identity)
        active[identity] = dict(source=source, members=row["members"], name=row["name"])
    for row in rows:
        for fragment in sorted(row.get("fragments", ())):
            if fragment not in active and len(owners[fragment]) == 1:
                redirects[fragment] = row["id"]
                retired.pop(fragment, None)
    for key in redirects:
        while redirects[key] in redirects:
            redirects[key] = redirects[redirects[key]]
    return dict(active=active, redirects=redirects, retired=retired)


def osm(path):
    """Named trail ways, signed routes, way end nodes and the road and path network."""
    import osmium
    relations = osmium.FileProcessor(str(path), osmium.osm.RELATION)
    ways = osmium.FileProcessor(str(path)).with_locations().with_filter(osmium.filter.EntityFilter(osmium.osm.WAY))
    factory = osmium.geom.WKBFactory()

    def linestring(way):
        try:
            return factory.create_linestring(way)
        except (RuntimeError, osmium.InvalidLocationError):
            return None
    return read_osm(relations, ways, linestring)


def plain_linestring(way):
    points = [(n.lon, n.lat) for n in way.nodes if n.location.valid()]
    return LineString(points).wkb if len(points) == len(way.nodes) and len(set(points)) > 1 else None


def read_osm(relations, processor, linestring=plain_linestring):
    from .curation import Network, motor_road, meaningful, path_way, route_is_road, street_way, trail_way
    routes, ways, nodes, required = [], {}, {}, set()

    def aliases(tags):
        return [s.strip() for key in ("alt_name", "loc_name", "old_name", "name:en")
                for s in tags.get(key, "").split(";") if s.strip()]

    for rel in relations:
        tags = rel.tags
        if tags.get("route") in {"hiking", "foot"} and meaningful(tags.get("name")) and walkable(tags):
            keys = [f"osm-w-{m.ref}" for m in rel.members if m.type == "w"]
            required.update(keys)
            routes.append((f"osm-r-{rel.id}", tags["name"], keys, aliases(tags)))
    # Road and path lines are read in longitude and latitude and projected together.
    network_lines, kinds, road_names, streets = [], [], [], {}
    for way in processor:
        tags = way.tags
        key = f"osm-w-{way.id}"
        name = tags.get("name", "") if trail_way(tags) and meaningful(tags.get("name")) else ""
        if (name or key in required) and walkable(tags) and len(way.nodes) >= 2:
            if all(n.location.valid() for n in way.nodes):
                geom = LineString([project(n.lon, n.lat) for n in way.nodes])
                ways[key] = name, geom, aliases(tags)
                nodes[key] = way.nodes[0].ref, way.nodes[-1].ref
                if key in required:
                    streets[key] = motor_road(tags) or street_way(tags)
        if "highway" in tags and tags.get("area") != "yes" and len(way.nodes) >= 2:
            kind = "road" if motor_road(tags) else "path" if path_way(tags) else None
            if kind and (line := linestring(way)) is not None:
                network_lines.append(line)
                kinds.append(kind)
                road_names.append(tags.get("name", "") if kind == "road" else "")
    to_albers = Transformer.from_crs(4326, 3310, always_xy=True)
    lines_ = shapely.transform(shapely.from_wkb(network_lines),
                               lambda xy: np.column_stack(to_albers.transform(xy[:, 0], xy[:, 1])))
    kinds = np.array(kinds)
    network = Network(lines_[kinds == "road"], [n for n, k in zip(road_names, kinds) if k == "road"],
                      lines_[kinds == "path"])
    routes = [route for route in routes if not route_is_road(
        {k: ways[k][1].length for k in route[2] if k in ways}, streets)]
    for key, (name, geom, alias) in list(ways.items()):
        if name and network.street(name, geom):
            ways[key] = "", geom, alias
    return ways, routes, nodes, network


def longest_overlap(geom, index, fallback=None):
    if index is None:
        return fallback
    tree, codes = index
    totals = defaultdict(float)
    for i in tree.query(geom):
        polygon = tree.geometries[i]
        if polygon.covers(geom):
            totals[codes[i]] += geom.length
        elif polygon.intersects(geom):
            totals[codes[i]] += polygon.intersection(geom).length
    return min(totals, key=lambda k: (-totals[k], k.zfill(8)), default=fallback)


def samples(geom):
    import math
    for part in lines(geom):
        for i in range(math.ceil(part.length / 30)):
            yield part.interpolate(i * 30)
        yield part.interpolate(part.length)


def ascent(geom, values):
    from statistics import median
    if len(lines(geom)) != 1 or not values or None in values or not geom.is_simple:
        return None, None
    profile = [values[0]] + [median(values[i-1:i+2]) for i in range(1, len(values)-1)] + [values[-1]]
    changes = [b-a for a, b in zip(profile, profile[1:])]
    gain = max(sum(max(0, x) for x in changes), sum(max(0, -x) for x in changes))
    mi, ft = geom.length / 1609.344, gain / 0.3048
    return round(gain, 1), ("Easy" if mi < 3 and ft < 500 else
                            "Moderate" if mi < 7 and ft < 1500 else "Strenuous")


class TrailIndex:
    """A 25 km partition indexes intersecting lines plus the full join halo."""
    def __init__(self, rows):
        self.rows = rows
        self.tree = STRtree([r["geom"] for r in rows])
        self.cells = {}

    def nearest(self, point):
        from math import floor
        x, y = (floor(v / 25000) * 25000 for v in (point.x, point.y))
        if (x,y) not in self.cells:
            window = box(x-100, y-100, x+25100, y+25100)
            indices = self.tree.query(window, predicate="intersects")
            self.cells[x,y] = indices, STRtree(self.tree.geometries[indices])
        indices, tree = self.cells[x,y]
        nearby = tree.query(point, predicate="dwithin", distance=100)
        return min((self.rows[indices[i]] for i in nearby),
                   key=lambda row: (round(row["geom"].distance(point) * 1000), row["id"]), default=None)
