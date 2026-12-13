"""Build local measurements and the aggregate-only preview from extracted inputs."""
import argparse
import json
from pathlib import Path
from time import monotonic

import shapely

from pipeline.build import digest
from .coverage import bridge_audit, joined, measure, projected, union
from .evidence import REVIEW
from .extract import CATALOG, PIN, WORK, catalog, peak_memory, save, source_ids
from .preview import render
from .sections import FOCAL, OTHER, wildlife


def analyze(args):
    start = monotonic()
    work = args.work / args.release
    out = args.out or work / args.mode
    out.mkdir(parents=True, exist_ok=True)
    trails = catalog(args.catalog)
    meta = json.loads((args.catalog / 'meta.json').read_bytes())
    if digest(args.state) != meta['inputs'].get(args.state.name):
        raise ValueError('State boundary does not match pinned California catalog')
    if args.mode == 'osm-control':
        ways = {int(k): (v[0], projected(shapely.from_wkb(v[1]))) for k, v in
                json.loads((work / 'ways.json').read_bytes()).items()}
        coverage_rows = {tid: dict(fraction=1, meets_90pct=True) for tid in trails if tid.startswith('osm-')}
        spans = {k: item[1] for k, item in ways.items()}
        coverage = None
        join = {}
    else:
        visual = source_ids(trails[FOCAL]) | source_ids(trails[OTHER])
        ways, hits, spans, join, overlay = joined(work, args.state, args.mode, visual)
        coverage_rows, coverage = measure(trails, ways, hits, spans, out)
    wildlife_start = monotonic()
    fork, geoms, publish = wildlife(trails, ways, spans, coverage_rows,
                                   args.work / 'eligible-private.json', args.review, out)
    if publish and args.mode != 'osm-control':
        render(out / 'mist-john-muir.png', fork, geoms, publish,
               union(part for items in overlay.values() for part in items))
    static_assets = [r['asset'] for r in json.loads((out / 'wildlife.json').read_bytes())['trials'] if 'asset' in r]
    result = dict(mode=args.mode, catalog=args.catalog.name, overture=args.release, coverage=coverage, join=join,
                  wildlifeSeconds=round(monotonic()-wildlife_start,3),
                  staticFiles=dict(count=len(static_assets), bytes=sum(a['bytes'] for a in static_assets),
                                   gzipBytes=sum(a['gzipBytes'] for a in static_assets),
                                   maxBytes=max((a['bytes'] for a in static_assets),default=0)),
                  seconds=round(monotonic()-start, 3), peakWorkingSetBytes=peak_memory())
    if args.mode == 'sources' and args.audit:
        result['bridgeAudit'] = bridge_audit(work)
    save(out / 'analysis-run.json', result)
    print(json.dumps(result, indent=2), flush=True)


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--mode', choices=['bridge','sources','osm-control'], default='bridge')
    p.add_argument('--release', default=PIN)
    p.add_argument('--catalog', type=Path, default=CATALOG)
    p.add_argument('--work', type=Path, default=WORK)
    p.add_argument('--out', type=Path)
    p.add_argument('--review', type=Path, default=REVIEW)
    p.add_argument('--state', type=Path, default=Path('.inputs/state.zip'))
    p.add_argument('--audit', action='store_true', help='Compare downloaded official bridge rows to inline sources')
    analyze(p.parse_args())
