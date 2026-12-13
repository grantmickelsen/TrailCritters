"""Package an existing release's posting shards into bounded static byte ranges."""
import argparse
import hashlib
import json
from pathlib import Path
import os
import shutil
import tempfile

from pipeline.build import digest, encode, validate
from pipeline import posting_packs


def bundle(source, output):
    source_meta = source/'meta.json'
    meta = json.loads(source_meta.read_bytes())
    manifest_path = meta['manifest']
    manifest = json.loads((source/manifest_path).read_bytes())
    old_paths = {item['path'] for entries in manifest['postings'].values() for item in entries}
    if not old_paths or any(not name.endswith('.json') for name in old_paths):
        raise ValueError('Expected an unpacked release with species postings')
    old_credits = set(manifest['credits'].values())
    manifest['credits'] = {}
    suffix = hashlib.sha256(encode([digest(source_meta), digest(Path(__file__)),
                                   digest(Path(posting_packs.__file__))])).hexdigest()[:8]
    release = meta['release'] + '-p' + suffix
    output.mkdir(parents=True, exist_ok=True)
    for name, expected in meta['hashes'].items():
        if digest(source/name) != expected:
            raise ValueError(f'Unverified source asset {name}')
    with tempfile.TemporaryDirectory(dir=output) as tmp:
        target = Path(tmp)/release
        target.mkdir()
        _, count = posting_packs.pack_postings(source, target, manifest['postings'])
        (target/manifest_path).write_bytes(encode(manifest))
        for name in sorted(meta['hashes'].keys() - old_paths - old_credits - {manifest_path}):
            origin, dest = source/name, target/name
            if name.startswith(('trail-', 'geometry-')) and name.endswith('.json'):
                records = json.loads(origin.read_bytes())
                for record in records.values() if isinstance(records, dict) else records:
                    record['version'] = release
                    for row in record.get('rows', []):
                        row['reference'] = None
                dest.write_bytes(encode(records))
            else:
                try:
                    os.link(origin, dest)
                except OSError:
                    shutil.copyfile(origin, dest)
        meta.update(release=release, hashes={p.name:digest(p) for p in target.iterdir()})
        (target/'meta.json').write_bytes(encode(meta))
        validate(target)
        if (output/release).exists():
            validate(output/release)
            if digest(target/'meta.json') != digest(output/release/'meta.json'):
                raise ValueError('Posting pack changed for an existing release')
        else:
            target.rename(output/release)
        pending = Path(tmp)/'current.json'
        pending.write_bytes(encode(dict(release=release)))
        pending.replace(output/'current.json')
    print(f'Packed {len(old_paths):,} posting files into {count:,} archives. Release {release}.', flush=True)
    return output/release


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    bundle(args.source, args.out)
