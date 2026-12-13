"""Test whether the pinned, privacy-reviewed reports support coarse trail sections."""
from collections import Counter, defaultdict
import gzip
import json

import numpy as np
from shapely.geometry import Point
from shapely.ops import substring

from pipeline.build import encode
from pipeline.calibration import ANIMALS, TRAILS
from pipeline.evidence import GROUPS, RULES
from pipeline.geometry import lines, project, unproject
from .coverage import THRESHOLD, trail_line, union
from .extract import save, source_ids


FOCAL, OTHER = 'osm-r-6451906', 'osm-r-1244828'
MIN_LENGTH = 500
TARGET_LENGTH = 1000
MIN_OBSERVERS = 5
MAX_DISTANCE = 100


def supported(visits, total):
    return (len(visits) >= RULES['profileDetections'] and len(total) >= RULES['profileVisits']
            and len({observer for observer, _ in visits}) >= MIN_OBSERVERS)


def sections(trail, spans, passed):
    full = trail_line(trail)
    pieces = []
    # Include every line part in the distance comparison, even pieces that
    # have insufficient length or Overture coverage to be displayed.
    extent = union(spans[k] for k in source_ids(trail) if k in spans).buffer(1, cap_style='flat')
    for i, line in enumerate(full.geoms):
        coords = np.asarray(line.coords)
        cumulative = np.r_[0, np.cumsum(np.linalg.norm(np.diff(coords, axis=0), axis=1))]
        count = max(1, round(line.length/TARGET_LENGTH))
        for j in range(count):
            start, end = j/count, (j+1)/count
            g = substring(line, start, end, normalized=True)
            confirmed = g.intersection(extent)
            usable = (passed and g.length >= MIN_LENGTH and full.length-g.length >= MIN_LENGTH
                      and confirmed.length/g.length >= THRESHOLD)
            pieces.append(dict(line=g, confirmed=confirmed, usable=usable,
                               spec=[i, endpoint(cumulative,start), endpoint(cumulative,end)]))
    return pieces


def endpoint(cumulative, fraction):
    if fraction == 0:
        return [0,0]
    if fraction == 1:
        return [len(cumulative)-2,1]
    distance = fraction * cumulative[-1]
    i = int(np.searchsorted(cumulative, distance, side='right')-1)
    return [i, round(float((distance-cumulative[i])/(cumulative[i+1]-cumulative[i])),6)]


def assign(point, radius, areas):
    distances = sorted((area['line'].distance(point), i) for i, area in enumerate(areas) if not area['line'].is_empty)
    closest, idx = distances[0]
    if closest + radius > MAX_DISTANCE:
        return None, 'corridor'
    # Distance to a line is 1-Lipschitz. The closest can get radius farther
    # away and another line radius nearer within the uncertainty disk.
    if len(distances) > 1 and distances[1][0] <= closest + 2*radius:
        return None, 'boundary'
    if not areas[idx]['usable']:
        return None, 'geometry'
    confirmed = areas[idx]['confirmed'].distance(point)
    if confirmed > closest + 1 or confirmed + radius > MAX_DISTANCE:
        return None, 'geometry'
    return idx, None


def evaluate(records, areas, groups=ANIMALS):
    counts, by_species, by_group = Counter(), defaultdict(set), defaultdict(set)
    labels, fallbacks = {}, defaultdict(set)
    for row in records:
        if row['group'] not in groups:
            continue
        sid, group, visit = row['species'], row['group'], tuple(row['visit'])
        labels[sid] = dict(scientific=row['scientific'], group=group)
        point = Point(project(row['lng'], row['lat']))
        radius = row['radius'] + point.distance(Point(project(*row['publisher'])))
        idx, reason = assign(point, radius, areas)
        counts['records'] += 1
        by_species[None,sid].add(visit)
        by_group[None,group].add(visit)
        if reason:
            counts[reason] += 1
            fallbacks[reason,sid].add(visit)
            continue
        counts['confidentRecords'] += 1
        by_species[idx,sid].add(visit)
        by_group[idx,group].add(visit)
    qualified, whole = defaultdict(list), set()
    for (idx,sid), visits in by_species.items():
        label = labels[sid]
        total = by_group[idx,label['group']]
        if supported(visits, total):
            if idx is None:
                whole.add(sid)
            else:
                qualified[idx].append(dict(species=sid, **label, detections=len(visits), groupVisits=len(total)))
    publish = {i: sorted(rows, key=lambda r: (-r['detections'],r['species'])) for i, rows in qualified.items()}
    species = {row['species'] for rows in publish.values() for row in rows}
    unclear = [sid for sid in whole - species if fallbacks['boundary',sid]]
    unclear.sort(key=lambda sid: (-len(fallbacks['boundary',sid]), sid))
    # Report the whole-trail aggregate. Small counts tied to a boundary are private.
    ambiguous = [dict(species=sid, **labels[sid], wholeVisits=len(by_species[None,sid])) for sid in unclear]
    return dict(counts), publish, whole, species, ambiguous


def asset(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = encode(data)
    path.write_bytes(payload)
    return dict(bytes=len(payload), gzipBytes=len(gzip.compress(payload, mtime=0)))


def pair(trails, ways, spans, records, out):
    mist, jmt = (source_ids(trails[tid]) for tid in (FOCAL,OTHER))
    shared = mist & jmt
    groups = [shared, mist-shared, jmt-mist]
    names = ['Shared approach', 'Mist Trail branch', 'John Muir Trail branch']
    # Restrict the alternative route display to the Yosemite fork area. Its
    # line still competes in assignment as far as the Mist corridor can reach.
    mist_geometry = trail_line(trails[FOCAL])
    local = mist_geometry.buffer(1800)
    geoms = [union(ways[key][1] for key in members).intersection(local) for members in groups]
    intersections = geoms[1].intersection(geoms[2])
    if geoms[2].geom_type != 'LineString' or intersections.geom_type != 'MultiPoint' or len(intersections.geoms) != 2:
        raise ValueError('The pinned fork geometry has changed')
    endpoints = sorted(geoms[2].project(point) for point in intersections.geoms)
    display = [*geoms[:2], substring(geoms[2], *endpoints)]
    areas = []
    for i, (g, keys, shown) in enumerate(zip(geoms, groups, display)):
        span = union(spans[key] for key in keys if key in spans).buffer(1, cap_style='flat')
        confirmed = g.intersection(span)
        fraction = min(1., shown.intersection(span).length/shown.length)
        areas.append(dict(line=g, usable=i < 2 and g.length >= MIN_LENGTH and fraction >= THRESHOLD,
                          confirmed=confirmed, coverage=fraction))
    counts, publish, whole, species, ambiguous = evaluate(records, areas)
    # The December verification targets Mist Trail. The alternative side is
    # geometry for disambiguation, with no independent wildlife intake here.
    geo = {name: [[[round(x,7),round(y,7)] for x,y in (unproject(*xy) for xy in part.coords)]
                  for part in lines(shown)] for name, shown in zip(names, display)}
    summary = dict(trails=[FOCAL,OTHER], sharedWays=len(shared),
                   geometry=[dict(name=n, metres=round(shown.length), fraction=round(a['coverage'], 6))
                             for n, a, shown in zip(names, areas, display)],
                   counts=counts, wholeSpecies=len(whole), sectionSpecies=len(species),
                   answers={names[i]: rows for i, rows in publish.items()}, ambiguous=ambiguous[:1])
    if publish:
        summary['asset'] = asset(out / 'assets/fork.json', dict(lines=geo, answers=summary['answers']))
    return summary, display, publish


def wildlife(trails, ways, spans, coverage_rows, evidence_path, comparison, out):
    records = defaultdict(list)
    for row in json.loads(evidence_path.read_bytes()):
        for tid in row['sites']:
            records[tid].append(row)
    top = {t['trailId']: {r['species_id'] for r in t['top']}
           for t in json.loads(comparison.read_bytes())['trails']}
    summary = []
    for tid, (name, _) in TRAILS.items():
        trail = trails[tid]
        if tid not in coverage_rows:
            summary.append(dict(trail=name, id=tid, excluded='USGS', focalRecords=len(records[tid])))
            continue
        data = coverage_rows[tid]
        areas = sections(trail, spans, data['meets_90pct'])
        counts, publish, whole, species, _ = evaluate(records[tid], areas)
        _, _, all_whole, all_species, _ = evaluate(records[tid], areas, GROUPS)
        report = dict(trail=name, id=tid, trailFraction=data['fraction'],
            focalRecords=len(records[tid]), validSections=sum(a['usable'] for a in areas),
            wholeSpecies=len(whole), sectionSpecies=len(species), topSectionSpecies=len(top[tid] & species),
            topSpecies=len(top[tid]), qualifyingSectionSpecies=sum(map(len,publish.values())), counts=counts,
            allGroupWholeSpecies=len(all_whole), allGroupSectionSpecies=len(all_species))
        if publish:
            answer = {i: [dict(species=r['species'], detections=r['detections'], groupVisits=r['groupVisits'])
                          for r in rows] for i, rows in publish.items()}
            report['asset'] = asset(out / f'assets/{tid}.json', dict(
                release=trail['version'], sections=[dict(linePart=a['spec'][0], start=a['spec'][1],
                                                         end=a['spec'][2], species=answer[i])
                                                    for i, a in enumerate(areas) if i in answer]))
        summary.append(report)
    fork, geoms, publish = pair(trails,ways,spans,records[FOCAL],out)
    save(out / 'wildlife.json', dict(minLengthM=MIN_LENGTH, minObservers=MIN_OBSERVERS,
        detections=RULES['profileDetections'], groupVisits=RULES['profileVisits'], trials=summary, fork=fork))
    return fork, geoms, publish
