"""Prepare the private, reusable Overture span input for a TrailCritters release."""
import argparse
from pathlib import Path

import duckdb
import shapely

from .coverage import joined
from .extract import PIN, WORK


def export(release, work, state, output):
    _, _, spans, _, _ = joined(work / release, state, 'sources')
    output.parent.mkdir(parents=True, exist_ok=True)
    pending = output.with_suffix('.part')
    with duckdb.connect() as db:
        db.execute('CREATE TABLE spans (release VARCHAR, way BIGINT, geometry BLOB)')
        keys = sorted(spans)
        db.execute('INSERT INTO spans SELECT ?, unnest(?::BIGINT[]), unnest(?::BLOB[])',
                   [release, keys, list(shapely.to_wkb([spans[key] for key in keys]))])
        db.execute('COPY spans TO ? (FORMAT PARQUET, COMPRESSION ZSTD)', [str(pending)])
    pending.replace(output)
    print(release, len(spans), 'ways,', output.stat().st_size, 'bytes', flush=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--release', default=PIN)
    parser.add_argument('--work', type=Path, default=WORK)
    parser.add_argument('--state', type=Path, default=Path('.inputs/state.zip'))
    parser.add_argument('--out', type=Path, default=Path('.inputs/overture-trail-spans.parquet'))
    args = parser.parse_args()
    export(args.release, args.work, args.state, args.out)
