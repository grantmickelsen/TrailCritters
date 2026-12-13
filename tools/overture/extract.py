"""Extract release-pinned Overture segments, bridge rows and catalog member ways."""
import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor
import ctypes
import json
from pathlib import Path
import re
import time
from xml.etree import ElementTree

import duckdb
import geopandas as gp
import osmium
import requests
import shapely
from shapely.geometry import LineString

from pipeline.build import digest, encode
from pipeline.geometry import walkable
from pipeline.review_geometry import rows


PIN = '2026-11-18.0'
CATALOG = Path('public/data/terrain-f0884f0f76c2')
STAC = 'https://stac.overturemaps.org'
S3 = 'https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/'
WORK = Path('.work/overture')


def save(path, data):
    temp = path.with_suffix('.part')
    temp.write_bytes(encode(data) + b'\n')
    temp.replace(path)


def peak_memory():
    if hasattr(ctypes, 'windll'):
        class Counters(ctypes.Structure):
            _fields_ = [('size', ctypes.c_ulong), ('faults', ctypes.c_ulong)] + [
                (key, ctypes.c_size_t) for key in ('peak', 'working', 'peak_paged', 'paged',
                    'peak_nonpaged', 'nonpaged', 'pagefile', 'peak_pagefile')]

        ctypes.windll.kernel32.GetCurrentProcess.restype = ctypes.c_void_p
        handle = ctypes.windll.kernel32.GetCurrentProcess()
        counts = Counters()
        counts.size = ctypes.sizeof(counts)
        if ctypes.windll.psapi.GetProcessMemoryInfo(ctypes.c_void_p(handle), ctypes.byref(counts), counts.size):
            return counts.peak
        return None
    import resource
    import sys
    peak = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return peak if sys.platform == 'darwin' else peak * 1024


def boundary(path, crs=4326):
    return gp.read_file(path, where="STATEFP='06'").to_crs(crs).geometry.iloc[0]


def source_ids(trail):
    return {int(key.removeprefix('osm-w-')) for key in trail['sources'] if key.startswith('osm-w-')}


def catalog(folder):
    return {trail['id']: trail for trail in rows(folder)}


def discover(release, bbox):
    def get(url, **params):
        response = requests.get(url, params=params, timeout=60)
        response.raise_for_status()
        return response

    index = get(f'{STAC}/{release}/transportation/segment/collection.json')
    urls = [link['href'] for link in index.json()['links'] if link['rel'] == 'item']
    with ThreadPoolExecutor(16) as pool:
        items = list(pool.map(get, urls))
    xmin, ymin, xmax, ymax = bbox
    segments = []
    for response in items:
        item = response.json()
        a, b, c, d = item['bbox']
        if a <= xmax and b <= ymax and c >= xmin and d >= ymin:
            asset = item['assets']['aws']
            segments.append(dict(id=item['id'], url=asset['href'], bytes=asset['file:size']))
    listing = get(S3, **{'list-type': 2, 'prefix': f'bridgefiles/{release}/provider=osm/'
                                                 'theme=transportation/type=segment/'})
    root = ElementTree.fromstring(listing.content)
    if root.findtext('{*}IsTruncated') != 'false':
        raise ValueError('Bridge listing is truncated')
    bridge = [dict(id=f'{i:05}', url=S3 + row.findtext('{*}Key'), bytes=int(row.findtext('{*}Size')),
                   etag=row.findtext('{*}ETag')) for i, row in enumerate(root.findall('{*}Contents'))]
    if not segments or not bridge:
        raise ValueError('Missing release objects')
    return dict(segments=segments, bridge=bridge, bbox=bbox,
                metadataBytes=sum(len(r.content) for r in [index, listing, *items]))


def extract_ways(folder, pbf, out):
    trails = catalog(folder)
    counts = Counter(tid.split('-')[0] for tid in trails)
    owners = defaultdict(set)
    relations = {}
    for tid, trail in trails.items():
        if tid.startswith('osm-'):
            for way in source_ids(trail):
                owners[way].add(tid)
        if tid.startswith('osm-r-'):
            relations[int(tid.split('-')[-1].split('~')[0])] = source_ids(trail)
    found = set()
    for rel in osmium.FileProcessor(str(pbf), osmium.osm.RELATION):
        if rel.id in relations:
            found.add(rel.id)
            if not relations[rel.id] <= {m.ref for m in rel.members if m.type == 'w'}:
                raise ValueError(f'Catalog membership differs for relation {rel.id}')
    if found != relations.keys():
        raise ValueError('Catalog relation missing from pinned PBF')
    ways = {}
    processor = osmium.FileProcessor(str(pbf)).with_locations().with_filter(
        osmium.filter.EntityFilter(osmium.osm.WAY))
    for way in processor:
        if way.id in owners and walkable(way.tags) and all(n.location.valid() for n in way.nodes):
            line = LineString([(n.lon, n.lat) for n in way.nodes])
            ways[way.id] = [way.version, shapely.to_wkb(line, hex=True)]
    if ways.keys() != owners.keys():
        raise ValueError('Missing source ways in pinned PBF')
    save(out / 'ways.json', ways)
    return dict(catalog=dict(counts), relations=len(relations), ways=len(ways))


def read_remote(kind, item, out, bbox, wanted):
    name = out / f'{kind}-{item["id"]}.parquet'
    stats = name.with_suffix('.json')
    if name.exists() and stats.exists():
        previous = json.loads(stats.read_bytes())
        if previous['url'] != item['url']:
            raise ValueError(f'Wrong cached object for {name}')
        return previous, True
    start = time.monotonic()
    with duckdb.connect() as db:
        db.execute("SET threads=1; SET memory_limit='1GB'; LOAD httpfs; SET http_timeout=120;")
        db.execute("SET enable_logging=true; SET logging_level='DEBUG'; SET logging_mode='ENABLE_SELECTED'; "
                   "SET enabled_log_types='HTTP'")
        if kind in ('segments', 'sources'):
            xmin, ymin, xmax, ymax = bbox
            regional = '''SELECT id, geometry::BLOB AS wkb, class, sources FROM read_parquet($url)
                       WHERE bbox.xmin <= $xmax AND bbox.xmax >= $xmin
                         AND bbox.ymin <= $ymax AND bbox.ymax >= $ymin'''
            params = dict(url=item['url'], xmin=xmin, ymin=ymin, xmax=xmax, ymax=ymax)
            query = f'SELECT id,wkb,class FROM ({regional})'
            if kind == 'sources':
                db.execute('CREATE TABLE wanted AS SELECT unnest(?::VARCHAR[]) AS way', [wanted])
                query = f'''WITH regional AS ({regional})
                      SELECT id,wkb,class,src.record_id,src."between",CAST(substr(wanted.way,2) AS BIGINT) AS way
                      FROM regional, unnest(list_filter(sources, src -> src.provider='osm')) AS t(src)
                      JOIN wanted ON split_part(src.record_id,'@',1)=wanted.way
                      WHERE regexp_full_match(src.record_id,'w[0-9]+(@[0-9]+)?')'''
        else:
            db.execute('CREATE TABLE wanted AS SELECT unnest(?::VARCHAR[]) AS way', [wanted])
            query = '''SELECT id, record_id, "between", CAST(substr(wanted.way,2) AS BIGINT) AS way
                       FROM read_parquet($url) JOIN wanted ON split_part(record_id,'@',1)=wanted.way
                       WHERE regexp_full_match(record_id,'w[0-9]+(@[0-9]+)?')'''
            params = dict(url=item['url'])
        params['file'] = str(name.with_suffix('.part'))
        count = db.execute(f'COPY ({query}) TO $file (FORMAT PARQUET, COMPRESSION ZSTD)', params).fetchone()[0]
        logs = db.sql("SELECT message FROM duckdb_logs WHERE type='HTTP'").fetchall()
    name.with_suffix('.part').replace(name)
    result = dict(**item, rows=count, seconds=round(time.monotonic()-start, 3), localBytes=name.stat().st_size)
    result.update(http_metrics(log[0] for log in logs))
    save(stats, result)
    if logs:
        name.with_suffix('.http').write_text('\n'.join(log[0] for log in logs), encoding='utf8')
    return result, False


def http_metrics(messages):
    counts = []
    for message in messages:
        request, _, response = message.partition("'response':")
        if "'type': GET" in request and (match := re.search(r'Content-Length=(\d+)', response, re.I)):
            counts.append(int(match[1]))
    return dict(downloadBytes=sum(counts), getRequests=len(counts)) if counts else {}


def run(args):
    start = time.monotonic()
    out = args.work / args.release
    out.mkdir(parents=True, exist_ok=True)
    if args.stage == 'ways':
        meta = json.loads((args.catalog / 'meta.json').read_bytes())
        if digest(args.pbf) != meta['inputs'].get(args.pbf.name):
            raise ValueError('PBF does not match the catalog')
        result = extract_ways(args.catalog, args.pbf, out)
    else:
        bounds = boundary(args.state).bounds
        bbox = [bounds[0]-.01, bounds[1]-.01, bounds[2]+.01, bounds[3]+.01]
        manifest = out / 'objects.json'
        if manifest.exists():
            objects = json.loads(manifest.read_bytes())
            if objects['bbox'] != bbox:
                raise ValueError('Extraction bounds changed')
        else:
            objects = discover(args.release, bbox)
            save(manifest, objects)
        wanted = sorted({f'w{way}' for trail in catalog(args.catalog).values()
                         if trail['id'].startswith('osm-') for way in source_ids(trail)}) if args.stage != 'segments' else []
        selected = objects['segments' if args.stage == 'sources' else args.stage]
        if args.parts:
            selected = [item for item in selected if item['id'] in args.parts]
            if len(selected) != len(set(args.parts)):
                raise ValueError('Unrecognized object IDs')
        result = dict(objects=len(selected), cached=0, rows=0, objectBytes=0, parquetBytes=0,
                      downloadBytes=0, measuredObjects=0)
        with ThreadPoolExecutor(args.workers) as pool:
            jobs = [pool.submit(read_remote, args.stage, item, out, bbox, wanted) for item in selected]
            from concurrent.futures import as_completed
            for job in as_completed(jobs):
                item, cached = job.result()
                result['cached'] += cached
                result['rows'] += item['rows']
                result['objectBytes'] += item['bytes']
                result['parquetBytes'] += item['localBytes']
                if 'downloadBytes' in item:
                    result['downloadBytes'] += item['downloadBytes']
                    result['measuredObjects'] += 1
                print(args.stage, item['id'], item['rows'], item['seconds'], 'cached' if cached else '', flush=True)
    result.update(seconds=round(time.monotonic()-start, 3), peakWorkingSetBytes=peak_memory(), catalog=args.catalog.name)
    save(out / f'{args.stage}-run.json', result)
    print(result, flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage', choices=['segments', 'bridge', 'sources', 'ways'])
    parser.add_argument('--release', default=PIN)
    parser.add_argument('--catalog', type=Path, default=CATALOG)
    parser.add_argument('--work', type=Path, default=WORK)
    parser.add_argument('--pbf', type=Path, default=Path('.inputs/california-261210.osm.pbf'))
    parser.add_argument('--state', type=Path, default=Path('.inputs/state.zip'))
    parser.add_argument('--workers', type=int, default=8)
    parser.add_argument('--parts', nargs='+', help='Restrict the scan to explicit object IDs')
    run(parser.parse_args())
