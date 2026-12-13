"""Measure catalog coverage through the OSM bridge and its linear references."""
from collections import Counter, defaultdict
import csv
import json
from time import monotonic

import duckdb
import numpy as np
from pyproj import Geod
import shapely
from shapely.geometry import LineString

from pipeline.geometry import lines, project
from .extract import boundary, peak_memory, save, source_ids


THRESHOLD = .90
TOLERANCE = 8  # metres, used only after joining the same OSM way ID
GEOD = Geod(ellps='WGS84')


def projected(g):
    return shapely.transform(g, project, interleaved=False)


def span(line, between):
    if between is None or between == [0, 1]:
        return line
    if len(between) != 2 or not 0 <= between[0] < between[1] <= 1:
        raise ValueError(f'Invalid Overture source fraction: {between}')
    coords = np.asarray(line.coords)
    bearings, _, lengths = GEOD.inv(*coords[:-1].T, *coords[1:].T)
    distances = np.r_[0, np.cumsum(lengths)]
    start, end = np.asarray(between) * distances[-1]

    def position(distance):
        i = int(np.clip(np.searchsorted(distances, distance, side='right') - 1, 0, len(lengths)-1))
        return GEOD.fwd(*coords[i], bearings[i], distance-distances[i])[:2]

    middle = coords[(distances > start) & (distances < end)]
    return LineString([position(start), *middle, position(end)])


def remote_names(work, kind, complete=True):
    manifest = json.loads((work / 'objects.json').read_bytes())
    items = manifest['segments' if kind == 'sources' else kind]
    paths = [work / f'{kind}-{item["id"]}.parquet' for item in items]
    found = [p for p in paths if p.is_file() and p.with_suffix('.json').is_file()]
    if not found or (complete and found != paths):
        raise ValueError('Incomplete ' + kind + ' extraction')
    return [str(path) for path in found]


def bridge_audit(work):
    sources = remote_names(work, 'sources')
    bridge = remote_names(work, 'bridge', complete=False)
    with duckdb.connect() as db:
        db.read_parquet(sources).create_view('source_matches')
        db.read_parquet(bridge).create_view('bridge_rows')
        scoped = db.sql('''SELECT DISTINCT b.id,b.way,b.record_id,b."between" AS span
                         FROM bridge_rows AS b SEMI JOIN source_matches AS s USING (id)''')
        scoped.create_view('local_bridge')
        agree, disagree = db.sql('''SELECT count(*) FILTER (WHERE found), count(*) FILTER (WHERE NOT found)
              FROM (SELECT EXISTS (FROM source_matches s WHERE t.id=s.id AND t.way=s.way
                     AND t.record_id=s.record_id AND t.span IS NOT DISTINCT FROM s."between") AS found
                    FROM local_bridge t)''').fetchone()
        keys, segments, partial = scoped.aggregate('count(distinct way), count(distinct id), '
                                               'count(*) filter (where span is not null and span != [0,1])').fetchone()
        info = dict(bridgeObjects=len(bridge), bridgeRowsKept=db.sql('SELECT count(*) FROM bridge_rows').fetchone()[0],
                    bridgeTuplesAtSourceSegmentID=agree+disagree, wayIDs=keys, segmentIDs=segments, partialRows=partial,
                    identical=agree, differing=disagree)
    return info


def joined(work, state, mode, visual_ways=()):
    start = monotonic()
    ways = {int(k): (v[0], projected(shapely.from_wkb(v[1]))) for k, v in
            json.loads((work / 'ways.json').read_bytes()).items()}
    state = boundary(state, 3310)
    shapely.prepare(state)
    ways = {k: (version, g if state.covers(g) else g.intersection(state)) for k, (version, g) in ways.items()}
    with duckdb.connect() as db:
        db.execute('SET threads=4')
        if mode == 'bridge':
            cursor = db.execute('''SELECT DISTINCT b.way,b.record_id,b.id,b."between",s.wkb,s.class
                  FROM read_parquet(?) AS b JOIN read_parquet(?) AS s USING (id)''',
                                [remote_names(work, 'bridge'), remote_names(work, 'segments')])
        else:
            cursor = db.execute('''SELECT DISTINCT way,record_id,id,"between",wkb,class
                                   FROM read_parquet(?)''', [remote_names(work, 'sources')])
        metrics = Counter()
        hits, covered, overlay = defaultdict(list), defaultdict(list), defaultdict(list)
        geoms, classes = {}, Counter()
        while batch := cursor.fetchmany(10000):
            for way, record, segment, between, wkb, kind in batch:
                metrics['joinedRows'] += 1
                version, member = ways[way]
                if '@' in record:
                    metrics['versionedRows'] += 1
                    if int(record.rsplit('@',1)[1]) != version:
                        metrics['differentVersionRows'] += 1
                if between is not None and between != [0, 1]:
                    metrics['partialRows'] += 1
                hits[way].append(segment)
                if segment not in geoms:
                    geoms[segment] = shapely.from_wkb(wkb)
                    classes[kind or 'unknown'] += 1
                clipped = projected(span(geoms[segment], between))
                # Flat ends prevent a matched interval from claiming more of the way
                # merely because it continues along the same bearing.
                mask = clipped.buffer(TOLERANCE, cap_style='flat')
                local = member.intersection(mask)
                if local.length:
                    covered[way].append(mask)
                    metrics['geometryCheckedRows'] += 1
                    if way in visual_ways:
                        overlay[way].append(clipped)
    # Clip each way once against the union of its Overture buffers. Unioning
    # separately clipped lines can count a coincident interval twice because
    # overlay inserts new floating-point vertices along the same source edge.
    spans = {way: ways[way][1].intersection(shapely.union_all(masks)) for way, masks in covered.items()}
    info = dict(metrics, matchingWays=len(hits), coveredWays=len(spans), matchingSegments=len(geoms),
                classes=dict(classes), seconds=round(monotonic()-start, 3), peakWorkingSetBytes=peak_memory())
    return ways, hits, spans, info, overlay


def union(geometries):
    return shapely.line_merge(shapely.union_all(list(geometries)))


def trail_line(trail):
    return projected(shapely.MultiLineString(trail['lines']))


def measure(trails, ways, hits, spans, out):
    result = {}
    counts = Counter()
    for tid, trail in trails.items():
        if not tid.startswith('osm-'):
            counts['USGS'] += 1
            continue
        keys = source_ids(trail)
        matches = {segment for way in keys for segment in hits.get(way, ())}
        # Union on catalog member geometry, so coincident members and repeated
        # Overture intervals contribute length once.
        members = [ways[way][1] for way in keys]
        geom = union(members)
        total = geom.length
        matched = [spans[way] for way in keys if way in spans]
        if sum(g.length for g in members) > total + .000001:
            # Intersect the original dissolved trail for entries with truly
            # overlapping members. The 2 mm mask absorbs overlay roundoff.
            mask = shapely.union_all([part.buffer(.002, cap_style='flat') for part in matched])
            covered = geom.intersection(mask).length
        else:
            covered = sum(g.length for g in matched)
        if abs(total-trail['length_m']) > max(1, .001*total):
            raise ValueError(f'Member length does not reproduce catalog trail {tid}: {total}, {trail["length_m"]}')
        if not total or covered > total + .001:
            raise ValueError(f'Invalid length for {tid}')
        fraction = min(1., covered/total)
        result[tid] = dict(trail_id=tid, name=trail['name'], member_ways=len(keys), segments=len(matches),
                           catalog_m=round(total, 3), covered_m=round(covered, 3),
                           fraction=round(fraction, 8), meets_90pct=fraction >= THRESHOLD)
        counts['candidate'] += 1
        counts['anyIDMatch'] += bool(matches)
        counts['anyCoveredLength'] += bool(covered)
        counts['meetThreshold'] += fraction >= THRESHOLD
    with (out / 'trail-coverage.csv').open('w', encoding='utf8', newline='') as file:
        writer = csv.DictWriter(file, fieldnames=list(next(iter(result.values()))))
        writer.writeheader()
        writer.writerows(result[tid] for tid in sorted(result))
    fraction = np.asarray([r['fraction'] for r in result.values()])
    counts['catalog'] = len(trails)
    counts['coveredM'] = round(sum(r['covered_m'] for r in result.values()), 2)
    counts['catalogCandidateM'] = round(sum(r['catalog_m'] for r in result.values()), 2)
    counts['catalogAllM'] = round(counts['catalogCandidateM'] + sum(t['length_m'] for t in trails.values()
                                                                   if not t['id'].startswith('osm-')), 2)
    summary = dict(counts, threshold=THRESHOLD, toleranceM=TOLERANCE,
                   coverageQuantiles=dict(zip((0, 10, 25, 50, 75, 90, 100), np.percentile(fraction, [0,10,25,50,75,90,100]))),
                   thresholds={str(t): int(sum(fraction >= t)) for t in (.8,.95,.99)},
                   byType={kind: dict(total=len(group), matches=sum(r['segments'] > 0 for r in group),
                                      meetThreshold=sum(r['meets_90pct'] for r in group)) for kind in ('osm-w','osm-r')
                           if (group := [r for k,r in result.items() if k.startswith(kind+'-')])})
    save(out / 'coverage.json', summary)
    return result, summary
