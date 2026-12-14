"""Aggregate eligible visits on coarse, Overture-backed catalog sections."""
from collections import defaultdict
from dataclasses import dataclass, field
import re

import duckdb
import shapely
from shapely.ops import substring

from .evidence import RULES
from .geometry import lines, unproject
from .route_pilot import JMT, MIST


INPUT = 'overture-trail-spans.parquet'
MIN_LENGTH = 500
TARGET_LENGTH = 1000
MIN_COVERAGE = .90
MIN_OBSERVERS = 5
CORRIDOR = 100


def merge(parts):
    return shapely.line_merge(shapely.union_all(list(parts)))


def load(path):
    with duckdb.connect() as db:
        release, = db.execute('SELECT DISTINCT release FROM read_parquet(?)', [str(path)]).fetchall()
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}\.\d+', release[0]):
            raise ValueError('Invalid Overture release')
        keys, geometries = zip(*db.execute('SELECT way, geometry FROM read_parquet(?)', [str(path)]).fetchall())
    spans = dict(zip(keys, shapely.from_wkb(list(geometries))))
    if len(spans) != len(keys):
        raise ValueError('Duplicate Overture source way')
    return release[0], spans


@dataclass(eq=False)
class Section:
    label: str
    line: object
    confirmed: object = None
    visits: dict = field(default_factory=lambda: defaultdict(set))
    hits: dict = field(default_factory=lambda: defaultdict(set))

    def match(self, mask):
        if self.line.length >= MIN_LENGTH:
            verified = self.line.intersection(mask)
            if verified.length >= MIN_COVERAGE * self.line.length:
                self.confirmed = verified
        return self

    def result(self):
        species = {}
        for (sid, group), hits in sorted(self.hits.items()):
            total = self.visits[group]
            if (len(hits) >= RULES['profileDetections'] and len(total) >= RULES['profileVisits']
                    and len({observer for observer, _ in hits}) >= MIN_OBSERVERS):
                species[sid] = [len(hits), len(total)]
        if not species:
            return None
        geo = shapely.transform(self.confirmed.simplify(1.5), unproject, interleaved=False)
        coordinates = [[[round(x, 6), round(y, 6)] for x, y in g.coords] for g in lines(geo)]
        coordinates = [part for part in coordinates if len(set(map(tuple, part))) > 1]
        return dict(label=self.label, lines=coordinates, reports=species) if coordinates else None


class SectionEvidence:
    def __init__(self, trails, spans):
        self.trails = {t['id']: t for t in trails if t['id'].startswith('osm-')}
        self.spans = spans
        self.routes = {}
        self.fork = self.named_fork()

    def footprint(self, trail):
        ways = [int(key.removeprefix('osm-w-')) for key in trail['members'] if key.startswith('osm-w-')]
        return merge(self.spans[k] for k in ways if k in self.spans).buffer(1, cap_style='flat')

    def named_fork(self):
        if MIST not in self.trails or JMT not in self.trails:
            return ()
        mist, jmt = (self.trails[k] for k in (MIST, JMT))
        shared = merge(lines(mist['geom'].intersection(jmt['geom'])))
        if shared.geom_type != 'LineString' or shared.length < MIN_LENGTH:
            return ()
        branch = merge(lines(mist['geom'].difference(shared)))
        other = merge(lines(jmt['geom'].difference(shared).intersection(mist['geom'].buffer(1800))))
        junctions = branch.intersection(other)
        if other.geom_type != 'LineString' or junctions.geom_type != 'MultiPoint' or len(junctions.geoms) != 2:
            return ()
        start, end = sorted(other.project(point) for point in junctions.geoms)
        alternative = substring(other, start, end)
        remainder = merge(g for g in (substring(other, 0, start), substring(other, end, other.length))
                          if g.geom_type == 'LineString')
        mist_mask, jmt_mask = self.footprint(mist), self.footprint(jmt)
        if reviewed := mist.get("hike_geometry"):
            # The bypass competes for observations near the split but does
            # not contribute detections to the selected Mist itinerary.
            bypass = branch.difference(reviewed["mist"].buffer(0.05))
            return (Section('Shared approach', reviewed["shared"]).match(mist_mask.intersection(jmt_mask)),
                    Section('Mist Trail branch', reviewed["mist"]).match(mist_mask),
                    Section('John Muir Trail branch', reviewed["muir"]).match(jmt_mask),
                    Section('', remainder), Section('', bypass))
        return (Section('Shared approach', shared).match(mist_mask.intersection(jmt_mask)),
                Section('Mist Trail branch', branch).match(mist_mask),
                Section('John Muir Trail branch', alternative).match(jmt_mask),
                Section('', remainder))

    def route(self, tid):
        if tid in self.routes:
            return self.routes[tid]
        trail = self.trails[tid]
        geom = trail['geom']
        if self.fork and tid in (MIST, JMT):
            shared, mist, jmt = self.fork[:3]
            geom = geom.difference(merge([shared.line, mist.line if tid == MIST else jmt.line]))
        mask = self.footprint(trail)
        areas = []
        if geom.length >= 2 * MIN_LENGTH and trail['geom'].intersection(mask).length >= MIN_COVERAGE * trail['geom'].length:
            for part in lines(geom):
                count = max(1, round(part.length / TARGET_LENGTH))
                for i in range(count):
                    piece = substring(part, i/count, (i+1)/count, normalized=True)
                    area = Section(f'Section {len(areas) + 1}', piece)
                    if geom.length - piece.length >= MIN_LENGTH:
                        area.match(mask)
                    areas.append(area)
        data = areas, shapely.STRtree([a.line for a in areas])
        self.routes[tid] = data
        return data

    def record(self, tid, sid, group, visit, point, radius):
        if tid not in self.trails or not 0 < radius <= CORRIDOR:
            return
        if self.fork and tid in (MIST, JMT) and min(a.line.distance(point) for a in self.fork[:3]) <= CORRIDOR:
            candidates = self.fork
        else:
            areas, tree = self.route(tid)
            candidates = [areas[i] for i in tree.query(point, predicate='dwithin', distance=3*CORRIDOR)]
        nearest = sorted(((a.line.distance(point), i, a) for i, a in enumerate(candidates) if not a.line.is_empty))
        if not nearest:
            return
        distance, _, area = nearest[0]
        if (area.confirmed is None or distance + radius > CORRIDOR
                or (len(nearest) > 1 and nearest[1][0] <= distance + 2 * radius)):
            return
        if area.confirmed.distance(point) > min(distance + 1, CORRIDOR - radius):
            return
        area.visits[group].add(visit)
        area.hits[sid, group].add(visit)

    def output(self):
        results = defaultdict(list)
        for tid, (areas, _) in self.routes.items():
            results[tid].extend(item for area in areas if (item := area.result()))
        if self.fork:
            shared, mist, jmt = self.fork[:3]
            for tid, branch in ((MIST, mist), (JMT, jmt)):
                results[tid][0:0] = [item for area in (shared, branch) if (item := area.result())]
        return {tid: areas for tid, areas in sorted(results.items()) if areas}

    def attach_hike_reports(self):
        trail = self.trails.get(MIST)
        if not self.fork or not trail or "hike" not in trail:
            return
        for key, area in zip(("shared", "mist", "muir"), self.fork):
            if report := area.result():
                trail["hike"]["segments"][key]["report"] = report
