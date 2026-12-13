"""Reproduce the selected December wildlife review into a private working file."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
from time import monotonic

import duckdb

from pipeline.build import digest
from pipeline.review import FIELDS, candidates, eligible, public_batches, verify
from .extract import CATALOG, WORK, peak_memory, save


REVIEW = Path('reports/2026-12/trail-calibration.json')
JOB = Path('.inputs/gbif-2026-12-01.json')


def prepare(job_path, folder, comparison, out, fetch):
    start = monotonic()
    if any(out.resolve().is_relative_to(Path(directory).resolve()) for directory in ('public', 'dist', 'reports')):
        raise ValueError('The private observation cache belongs outside release and report directories')
    out.mkdir(parents=True, exist_ok=True)
    job = json.loads(job_path.read_bytes())
    report = json.loads(comparison.read_bytes())
    snapshot = job_path.parent / ('review-' + job['key'])
    parquet = snapshot / 'gbif.parquet'
    pin = json.loads((snapshot / 'gbif-digests.json').read_bytes())
    if (report['doi'] != job['doi'] or report['geometry'] != folder.name
            or pin['archive'] != job['sha256'] or pin['parquet'] != digest(parquet)
            or pin['parser'] != digest(Path('pipeline/dwca.py'))):
        raise ValueError('Private evidence or published comparison differs from the pinned review')
    cutoff = datetime.fromisoformat(job_path.stem.removeprefix('gbif-')).replace(tzinfo=timezone.utc)
    with duckdb.connect() as db:
        eligible(db, parquet)
        records, _ = candidates(db, folder)
        urls = [f'https://www.inaturalist.org/observations/{oid}' for oid in records]
        db.execute('CREATE TABLE chosen AS SELECT unnest(?::VARCHAR[]) AS url', [urls])
        # Use the larger of the two reported uncertainties. Keep the coordinate
        # rounding difference too when the publisher and GBIF points differ.
        attribution = {int(url.rsplit('/', 1)[1]): (url, radius, creator) for url, radius, creator in db.sql(
            'SELECT url, max(accuracy), min(creator) FROM eligible JOIN chosen ON occurrence=url GROUP BY url').fetchall()}
    assignments = hashlib.sha256()
    for oid, row in sorted(records.items()):
        assignments.update(f"{oid}\t{row['trail']}\t{','.join(row['sites'])}\n".encode())
    if assignments.hexdigest() != report['assignmentSha256']:
        raise ValueError('Assignments do not reproduce the published December comparison')
    keys = sorted(records)
    cache = snapshot / 'privacy'
    if not fetch:
        for offset in range(0, len(keys), 200):
            values = ','.join(map(str, keys[offset:offset+200]))
            key = hashlib.sha256((FIELDS + values).encode()).hexdigest()
            if not (cache / (key + '.json')).is_file():
                raise ValueError('Missing pinned privacy batch in the private comparison cache')
    hashes, focal = [], []
    privacy = Counter()
    for chunk, items, sha in public_batches(keys, cache):
        hashes.append(sha)
        for oid in chunk:
            row, item = records[oid], items.get(oid)
            result = verify(row, item, cutoff)
            if isinstance(result, str):
                privacy[result] += 1
            elif row['sites']:
                url, radius, creator = attribution[oid]
                focal.append(dict(**row, visit=result, accuracy=radius, radius=max(radius, item['positional_accuracy']),
                                  publisher=item['geojson']['coordinates'], url=url, creator=creator,
                                  date=item.get('time_observed_at') or item['observed_on']))
    if (hashlib.sha256(''.join(hashes).encode()).hexdigest() != report['privacyBatchDigest']
            or privacy != Counter(report['exclusions']) or len(records)-sum(privacy.values()) != report['verified']):
        raise ValueError('Verification does not reproduce the published December comparison')
    save(out / 'eligible-private.json', focal)
    info = dict(focalRecords=len(focal), reviewCandidates=len(records), reviewVerified=report['verified'],
                doi=job['doi'], seconds=round(monotonic()-start, 3), peakWorkingSetBytes=peak_memory())
    save(out / 'evidence-run.json', info)
    print(info, flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--job', type=Path, default=JOB)
    parser.add_argument('--catalog', type=Path, default=CATALOG)
    parser.add_argument('--review', type=Path, default=REVIEW)
    parser.add_argument('--work', type=Path, default=WORK)
    parser.add_argument('--fetch', action='store_true')
    args = parser.parse_args()
    prepare(args.job, args.catalog, args.review, args.work, args.fetch)
