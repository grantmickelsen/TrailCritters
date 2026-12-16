"""Add Overture area names, trailhead facilities and gateway towns to a released trail catalog.

extract  Download the pinned California Overture slices this step reads.
build    Write context/<release>.json.gz for one release and refresh the review lists.
places   Write tools/overture-places.json with gateway towns the Census list lacks.
"""
import argparse
import csv
import gzip
import json
import math
from pathlib import Path
import re
import time

import duckdb
import geopandas as gp
import numpy as np
import requests
import shapely

from pipeline.build import encode
from pipeline.geometry import fold
from pipeline.review_geometry import rows


PIN = '2026-11-18.0'
WORK = Path(f'.work/overture/{PIN}/context')
PBF = Path('.inputs/california-261210.osm.pbf')
REVIEW = Path('tools/overture/review')
OUT = Path('context')
PLACES = Path('tools/overture-places.json')
CENSUS = Path('tools/california-places.json')
FORMAT = 'trailcritters-trail-context-v1'
CA = (-124.48, 32.53, -114.13, 42.01)
S3 = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/'
# A facility within this distance of a trail end is "at the start".
START = 400
# The scene shows facilities this close to the trail line.
NEAR = 400
# An untagged lot takes the surface of its own access road within this distance.
ROAD = 30
# Square meters per space, the interquartile range of 739 trailhead lots with a capacity tag.
SPACE = (22, 45)
LIMITS = dict(parking=3, toilet=3, water=2, kiosk=2)
# Prefer the best known land manager when several areas contain a trail.
RANK = dict(national_park=0, state_park=1, protected_landscape_seascape=2, natural_monument=2, park=3,
            nature_reserve=3, strict_nature_reserve=3, wilderness_area=4, forest=5, species_management_area=6,
            protected=6, aboriginal_land=7)
PAVED = {'asphalt', 'paved', 'concrete', 'concrete:plates', 'concrete:lanes', 'paving_stones', 'sett', 'chipseal'}
GRAVEL = {'gravel', 'fine_gravel', 'compacted', 'pebblestone'}
DIRT = {'dirt', 'ground', 'unpaved', 'earth', 'sand', 'grass', 'mud', 'native', 'woodchips'}
CLOSED = {'private', 'no', 'customers', 'permit', 'delivery', 'employees'}
LATRINE = {'pitlatrine', 'vault', 'composting', 'bucket', 'chemical', 'tank'}
KIOSK = {'board', 'map', 'office', 'visitor_centre'}
OFFICIAL = ('nps.gov', 'fs.usda.gov', 'parks.ca.gov', 'blm.gov', 'fws.gov', '.gov', '.ca.us', '.org')
AREA_CATEGORIES = ('national_park', 'park', 'nature_reserve', 'state_park', 'forest')


def text(value):
    return value.strip() if isinstance(value, str) else ''


def surface(tag):
    tag = text(tag).lower()
    if tag in PAVED:
        return 'paved'
    if tag in GRAVEL:
        return 'gravel'
    return 'dirt' if tag in DIRT else None


def road_surface(values):
    kinds = {surface(v) for v in values or []}
    return kinds.pop() if len(kinds) == 1 else None


def spaces(capacity, area):
    if capacity and re.fullmatch(r'\s*\d{1,4}\s*', str(capacity)) and int(capacity) > 0:
        return [int(capacity)] * 2
    if area and area >= 40:
        return [max(1, round(area / SPACE[1])), max(1, round(area / SPACE[0]))]
    return None


def toilet(disposal, portable, area):
    if text(portable).lower() == 'yes':
        return 'portable'
    disposal = text(disposal).lower()
    if disposal == 'flush':
        return 'restroom'
    if disposal in LATRINE:
        return 'outhouse'
    return 'restroom' if area and area >= 20 else 'outhouse'


def public(access):
    return text(access).lower() not in CLOSED


def resolve(overture, tags, override=None):
    """Show the current name of the same OSM object and keep every other name searchable."""
    current = tags.get('name:en') or tags.get('name') or overture
    display = override or current
    others = [override and current, overture]
    for key in ('official_name', 'official_name:en', 'alt_name', 'alt_name:en', 'old_name', 'old_name:en'):
        others.extend((tags.get(key) or '').split(';'))
    aka, seen = [], {fold(display)}
    for name in others:
        name = (name or '').strip()
        if name and fold(name) not in seen:
            seen.add(fold(name))
            aka.append(name)
    return display, aka


def order(candidate):
    return RANK.get(candidate['class'], 6), candidate['area']


def choose(current, candidates):
    """Pick the area a trail mostly lies in, keeping a release label that already names a park."""
    inside = sorted((c for c in candidates if c['share'] >= 0.5), key=order)
    if current and not current.endswith(' County'):
        key = fold(current)
        return next((c for c in inside if key in {fold(c['name']), *map(fold, c['aka'])}), None)
    return inside[0] if inside else None


def link_rank(url):
    host = re.sub(r'^https?://', '', url or '').split('/')[0].lower()
    return next((i for i, suffix in enumerate(OFFICIAL) if host.endswith(suffix)), len(OFFICIAL))


def osm_ids(record_ids):
    found = []
    for record in [] if record_ids is None else list(record_ids):
        match = re.fullmatch(r'([wr])(\d+)(?:@\d+)?', text(record))
        if match:
            found.append((dict(w='way', r='relation')[match[1]], int(match[2])))
    return found


def connect():
    con = duckdb.connect()
    con.execute("LOAD httpfs; SET s3_region='us-west-2'")
    return con


def collection(theme, kind):
    base = f'https://stac.overturemaps.org/{PIN}/{theme}/{kind}/'
    index = requests.get(base + 'collection.json', timeout=60).json()
    items = [requests.get(link['href'] if link['href'].startswith('http') else base + link['href'].lstrip('./'),
                          timeout=60).json() for link in index['links'] if link['rel'] == 'item']
    hits = []
    for item in items:
        w, s, e, n = item['bbox']
        if w <= CA[2] and e >= CA[0] and s <= CA[3] and n >= CA[1]:
            hits.append(next(iter(item['assets'].values()))['href'].replace(S3, 's3://overturemaps-us-west-2/'))
    return hits


def extract(work):
    work.mkdir(parents=True, exist_ok=True)
    con = connect()
    box = f'bbox.xmin<={CA[2]} AND bbox.xmax>={CA[0]} AND bbox.ymin<={CA[3]} AND bbox.ymax>={CA[1]}'
    queries = dict(
        places=('places', 'place', f"""SELECT id, names.primary AS name, taxonomy.primary AS category, confidence,
            websites, addresses[1].region AS region, geometry FROM {{}} WHERE {box}
            AND taxonomy.primary IN {AREA_CATEGORIES}"""),
        infrastructure=('base', 'infrastructure', f"""SELECT id, names.primary AS name, class, source_tags, geometry
            FROM {{}} WHERE {box} AND class IN ('parking', 'toilets', 'drinking_water', 'information')"""),
        land_use=('base', 'land_use', f"""SELECT id, names.primary AS name, subtype, class,
            list_transform(sources, s -> s.record_id) AS record_ids, geometry FROM {{}} WHERE {box}
            AND (subtype = 'protected' OR (subtype = 'park' AND class = 'park'))"""),
        road_surface=('transportation', 'segment', f"""SELECT id, class, road_surface, geometry FROM {{}}
            WHERE {box} AND subtype = 'road' AND road_surface IS NOT NULL
            AND class IN ('service', 'track', 'unclassified')"""),
        divisions=('divisions', 'division', """SELECT id, names.primary AS name, subtype, class, population,
            parent_division_id, geometry FROM {} WHERE country = 'US' AND region = 'US-CA'"""),
    )
    for name, (theme, kind, query) in queries.items():
        start = time.time()
        source = f'read_parquet({collection(theme, kind)})'
        con.execute(f"COPY ({query.format(source)}) TO '{(work / name).as_posix()}.parquet' "
                    "(FORMAT parquet, COMPRESSION zstd)")
        print(f'{name}: {time.time() - start:.0f}s', flush=True)


def frame(con, sql):
    table = con.execute(sql).df()
    geometry = gp.GeoSeries.from_wkb([bytes(b) for b in table.pop('geometry')], crs=4326)
    return gp.GeoDataFrame(table, geometry=geometry).to_crs(3310)


def osm_names(pbf, wanted):
    """Read current name tags for OSM ways and relations without pyosmium, which hangs on Windows exit."""
    if not wanted or not pbf.exists():
        return {}
    con = duckdb.connect()
    con.execute('INSTALL spatial; LOAD spatial')
    con.execute('CREATE TABLE wanted (kind VARCHAR, id BIGINT)')
    con.executemany('INSERT INTO wanted VALUES (?, ?)', sorted(wanted))
    found = con.execute(f"""SELECT o.kind, o.id, o.tags FROM ST_ReadOSM('{pbf.as_posix()}') o
        JOIN wanted w ON w.kind = o.kind AND w.id = o.id""").fetchall()
    return {(kind, id): {k: v for k, v in (tags or {}).items() if 'name' in k} for kind, id, tags in found}


def read_review(path, key):
    if not path.exists():
        return {}
    with path.open(encoding='utf8', newline='') as source:
        return {row[key]: row for row in csv.DictReader(source)}


def write_review(path, fields, items):
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('w', encoding='utf8', newline='') as output:
        writer = csv.DictWriter(output, fields, lineterminator='\n')
        writer.writeheader()
        writer.writerows(items)


def ring(geometry):
    if geometry.geom_type == 'MultiPolygon':
        geometry = max(geometry.geoms, key=lambda part: part.area)
    if geometry.geom_type != 'Polygon':
        return None
    outline = geometry.exterior.simplify(1)
    for tolerance in (2, 4, 8):
        if len(outline.coords) <= 24:
            break
        outline = geometry.exterior.simplify(tolerance)
    lonlat = gp.GeoSeries([outline], crs=3310).to_crs(4326).iloc[0]
    return [[round(x, 5), round(y, 5)] for x, y in lonlat.coords[:-1]]


def facilities(con, work, trails):
    infra = frame(con, f"""SELECT id, name, class, source_tags['access'] AS access, source_tags['parking'] AS parking,
        source_tags['surface'] AS surface, source_tags['capacity'] AS capacity, source_tags['portable'] AS portable,
        source_tags['toilets:disposal'] AS disposal, source_tags['information'] AS information, geometry
        FROM '{(work / 'infrastructure.parquet').as_posix()}'""")
    kind = infra['class'].map(dict(parking='parking', toilets='toilet', drinking_water='water', information='kiosk'))
    keep = kind.notna() & infra.access.map(public)
    keep &= (kind != 'parking') | ~infra.parking.isin(['multi-storey', 'underground', 'rooftop'])
    keep &= (kind != 'kiosk') | infra.information.isin(KIOSK)
    infra = infra[keep].assign(kind=kind[keep]).reset_index(drop=True)
    infra['footprint'] = infra.geometry.area.where(infra.geometry.geom_type.isin(['Polygon', 'MultiPolygon']))
    roads = frame(con, f"SELECT road_surface, geometry FROM '{(work / 'road_surface.parquet').as_posix()}'")
    roads['surface'] = [road_surface([part['value'] for part in values]) for values in roads.road_surface]
    roads = roads[roads.surface.notna()][['surface', 'geometry']]
    lots = infra[(infra.kind == 'parking') & infra.surface.map(surface).isna()][['geometry']]
    near = gp.sjoin_nearest(lots, roads, max_distance=ROAD, how='inner').groupby(level=0)['surface'].first()
    infra['finish'] = infra.surface.map(surface).fillna(near)
    points = infra.set_geometry(infra.geometry.representative_point())
    pairs = gp.sjoin(points[['geometry']], trails[['geometry']], predicate='dwithin', distance=NEAR)
    facility, trail = pairs.index.to_numpy(), pairs.index_right.to_numpy()
    spots = np.asarray(points.geometry.values)[facility]
    line = shapely.distance(spots, np.asarray(trails.geometry.values)[trail])
    start = shapely.distance(spots, np.asarray(trails['ends'].values)[trail])
    picked = {}
    for f, t, d, s in sorted(zip(facility, trail, line, start), key=lambda x: (x[1], x[3] > START, x[2])):
        chosen = picked.setdefault(t, {})
        kind = infra.kind.iat[f]
        if len(chosen.setdefault(kind, [])) < LIMITS[kind]:
            chosen[kind].append((f, s <= START))
    lonlat = points.to_crs(4326).geometry
    outlines = {}
    records = {}
    for t, kinds in picked.items():
        items = []
        for kind, found in kinds.items():
            for f, at_start in found:
                row, point = infra.iloc[f], lonlat.iat[f]
                item = dict(k=kind, c=[round(point.x, 5), round(point.y, 5)])
                if at_start:
                    item['a'] = 1
                if isinstance(row['name'], str) and row['name'].strip():
                    item['name'] = row['name'].strip()
                if kind in ('parking', 'toilet') and row.footprint == row.footprint:
                    footprint = outlines[f] if f in outlines else outlines.setdefault(f, ring(row.geometry))
                    if footprint:
                        item['g'] = footprint
                if kind == 'parking':
                    if isinstance(row.finish, str):
                        item['s'] = row.finish
                    if count := spaces(row.capacity, row.footprint if row.footprint == row.footprint else None):
                        item['n'] = count
                if kind == 'toilet':
                    item['t'] = toilet(row.disposal, row.portable, row.footprint)
                items.append(item)
        records[trails.id.iat[t]] = sorted(items, key=lambda x: ('a' not in x, x['k'], x['c']))
    return records


def areas(con, work, trails, pbf):
    land = frame(con, f"""SELECT id, name, subtype, class, record_ids, geometry
        FROM '{(work / 'land_use.parquet').as_posix()}' WHERE name IS NOT NULL
        AND (subtype = 'protected' OR (subtype = 'park' AND class = 'park'))""")
    land = land[land.geometry.geom_type.isin(['Polygon', 'MultiPolygon'])].copy()
    land['class'] = land['class'].where(land.subtype == 'protected', 'park')
    land['geometry'] = shapely.make_valid(shapely.simplify(np.asarray(land.geometry.values), 10))
    land['size'] = land.geometry.area
    land = land[land['size'] > 0].reset_index(drop=True)
    pairs = gp.sjoin(trails[['geometry']], land[['geometry']], predicate='intersects')
    trail, polygon = pairs.index.to_numpy(), pairs.index_right.to_numpy()
    inside = shapely.length(shapely.intersection(np.asarray(trails.geometry.values)[trail],
                                                 np.asarray(land.geometry.values)[polygon]))
    share = inside / np.maximum(trails.length_m.to_numpy()[trail], 1)
    keep = share >= 0.5
    trail, polygon, share = trail[keep], polygon[keep], share[keep]
    wanted = {pair for ids in land.record_ids.iloc[np.unique(polygon)] for pair in osm_ids(ids)[:1]}
    tags = osm_names(pbf, wanted)
    overrides = read_review(REVIEW / 'area-names.csv', 'osm_id')
    named = {}
    for index in np.unique(polygon):
        row = land.iloc[index]
        source = (osm_ids(row.record_ids) or [None])[0]
        key = f'{source[0][0]}{source[1]}' if source else row.id
        override = (overrides.get(key) or {}).get('override') or None
        display, aka = resolve(row['name'], tags.get(source, {}), override)
        named[index] = dict(name=display, aka=aka, osm_id=key, overture=row['name'], **{'class': row['class']},
                            area=row['size'])
    candidates = {}
    for t, p, s in zip(trail, polygon, share):
        candidates.setdefault(t, []).append(dict(named[p], share=s))
    chosen = {}
    for t in range(len(trails)):
        if pick := choose(trails['label'].iat[t], candidates.get(t, [])):
            chosen[trails.id.iat[t]] = pick
    return chosen


def area_links(con, work, chosen):
    """Offer an official website for each area. Only reviewed URLs reach the app."""
    counts = {}
    for area in chosen.values():
        counts.setdefault(area['name'], [area, 0])[1] += 1
    places = con.execute(f"""SELECT name, category, confidence, websites[1] AS site
        FROM '{(work / 'places.parquet').as_posix()}' WHERE websites[1] IS NOT NULL AND confidence >= 0.6
        AND region IN ('US-CA', 'CA') AND category IN {AREA_CATEGORIES}""").fetchall()
    sites = {}
    for name, category, confidence, site in places:
        sites.setdefault(fold(name or ''), []).append((link_rank(site), -confidence, site, f'{name} ({category})'))
    previous = read_review(REVIEW / 'area-links.csv', 'area')
    review = []
    for name, (area, count) in sorted(counts.items(), key=lambda item: (-item[1][1], item[0])):
        offers = sorted(offer for key in [name, *area['aka']] for offer in sites.get(fold(key), []))
        old = previous.get(name, {})
        candidate = re.sub(r'^http://', 'https://', offers[0][2]) if offers else ''
        review.append(dict(area=name, **{'class': area['class']}, trails=count, candidate_url=candidate,
                           source_place=offers[0][3] if offers else '', approved=old.get('approved', '')))
    # Keep reviewed areas that no trail reaches in this release, so the decision is there if one returns.
    kept = [dict(row, trails=0) for name, row in sorted(previous.items())
            if name not in counts and (row.get('approved') or '').strip()]
    write_review(REVIEW / 'area-links.csv',
                 ['area', 'class', 'trails', 'candidate_url', 'source_place', 'approved'], review + kept)
    return approved_links(review)


def approved_links(review):
    """'yes' approves the candidate. An https URL replaces it. Anything else shows no link."""
    links = {}
    for row in review:
        choice = (row.get('approved') or '').strip()
        if choice.lower() == 'yes':
            url = row['candidate_url'].strip()
            if url and '://' not in url:
                url = 'https://' + url  # Overture stores some websites without a scheme
        else:
            url = choice
        if url.startswith('https://') and '.' in url.split('/')[2]:
            links[row['area']] = url
    return links


def name_review(chosen):
    previous = read_review(REVIEW / 'area-names.csv', 'osm_id')
    found = {}
    for area in chosen.values():
        if fold(area['name']) != fold(area['overture']) or area['osm_id'] in previous:
            item = found.setdefault(area['osm_id'], dict(
                osm_id=area['osm_id'], overture_name=area['overture'], display=area['name'],
                also_known_as='; '.join(area['aka']), trails=0,
                override=(previous.get(area['osm_id']) or {}).get('override', '')))
            item['trails'] += 1
    write_review(REVIEW / 'area-names.csv',
                 ['osm_id', 'overture_name', 'display', 'also_known_as', 'trails', 'override'],
                 sorted(found.values(), key=lambda item: -item['trails']))


def build(release_dir, work, pbf, out, review=True):
    start = time.time()
    meta = json.loads((release_dir / 'meta.json').read_bytes())
    items = list(rows(release_dir))
    lines = [shapely.MultiLineString(trail['lines']) for trail in items]
    ends = [shapely.MultiPoint([p for part in trail['lines'] for p in (part[0], part[-1])]) for trail in items]
    trails = gp.GeoDataFrame(dict(id=[t['id'] for t in items], label=[t.get('area') or '' for t in items]),
                             geometry=lines, crs=4326).to_crs(3310)
    trails['ends'] = gp.GeoSeries(ends, crs=4326).to_crs(3310).values
    trails['length_m'] = trails.geometry.length
    print(f'{len(trails):,} trails from {meta["release"]}', flush=True)
    con = connect()
    found = facilities(con, work, trails)
    chosen = areas(con, work, trails, pbf)
    links = area_links(con, work, chosen) if review else read_links()
    if review:
        name_review(chosen)
    table, index, context = [], {}, {}
    for trail in items:
        entry = {}
        if area := chosen.get(trail['id']):
            key = area['name']
            if key not in index:
                index[key] = len(table)
                record = dict(name=key, **{'class': area['class']})
                if area['aka']:
                    record['aka'] = area['aka']
                if key in links:
                    record['link'] = links[key]
                table.append(record)
            entry['a'] = index[key]
        if trail['id'] in found:
            entry['x'] = found[trail['id']]
        if entry:
            context[trail['id']] = entry
    data = dict(format=FORMAT, release=meta['release'], overture=PIN,
                osm=pbf.name if pbf.exists() else None, areas=table, trails=context)
    out.mkdir(parents=True, exist_ok=True)
    path = out / f'{meta["release"]}.json.gz'
    with path.open('wb') as raw, gzip.GzipFile(filename='', fileobj=raw, mode='wb', mtime=0) as stream:
        stream.write(encode(data))
    flags = sum(any(x.get('a') for x in entry.get('x', [])) for entry in context.values())
    print(f'{len(context):,} trails with context, {flags:,} with a facility at the start, '
          f'{sum("a" in e for e in context.values()):,} with an Overture area, {len(table):,} areas, '
          f'{len(links):,} reviewed links. {path} {path.stat().st_size:,} bytes in {time.time() - start:.0f}s')
    return path


def read_links():
    return approved_links(read_review(REVIEW / 'area-links.csv', 'area').values())


def gateway_places(work, census=CENSUS, output=PLACES):
    """List Overture localities hikers search for that the Census place list lacks."""
    con = duckdb.connect()
    rows_ = con.execute(f"""SELECT id, name, subtype, class, parent_division_id, geometry
        FROM '{(work / 'divisions.parquet').as_posix()}'""").fetchall()
    known = json.loads(census.read_text(encoding='utf8'))
    names, counts = set(), {}
    for row in known:
        names.add(fold(row[0]))
        counts[fold(row[0])] = counts.get(fold(row[0]), 0) + 1
    # Like the Census list, tell duplicate names apart by the nearest uniquely named place.
    references = [row for row in known if counts[fold(row[0])] == 1 and not re.fullmatch(r'\d{5}', row[0])]
    places = []
    for id, name, subtype, kind, parent, geometry in rows_:
        if subtype != 'locality' or not name or kind not in (None, 'hamlet', 'village', 'town', 'city'):
            continue
        point = shapely.from_wkb(bytes(geometry))
        if point.geom_type != 'Point' or fold(name) in names or len(fold(name)) < 3:
            continue
        places.append([name, round(point.x, 5), round(point.y, 5)])
    seen = {}
    for place in places:
        seen[fold(place[0])] = seen.get(fold(place[0]), 0) + 1
    scale = math.cos(math.radians(37))
    for place in places:
        if seen[fold(place[0])] > 1:
            nearest = min(references, key=lambda c: ((c[1] - place[1]) * scale) ** 2 + (c[2] - place[2]) ** 2)
            place.append(nearest[0])
    places.sort(key=lambda p: (fold(p[0]), p[1], p[2]))
    output.write_text('[\n' + ',\n'.join(json.dumps(p, ensure_ascii=False) for p in places) + '\n]\n',
                      encoding='utf8', newline='\n')
    print(f'{len(places):,} gateway places written to {output}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('command', choices=['extract', 'build', 'places'])
    parser.add_argument('--release', type=Path, help='Release folder, such as public/data/<release>')
    parser.add_argument('--work', type=Path, default=WORK)
    parser.add_argument('--pbf', type=Path, default=PBF)
    parser.add_argument('--out', type=Path, default=OUT)
    parser.add_argument('--no-review', action='store_true', help='Read the review lists without rewriting them')
    args = parser.parse_args()
    if args.command == 'extract':
        extract(args.work)
    elif args.command == 'build':
        build(args.release, args.work, args.pbf, args.out, not args.no_review)
    else:
        gateway_places(args.work)
