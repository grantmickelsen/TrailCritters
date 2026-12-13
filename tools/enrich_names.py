"""Add common animal names to an existing immutable wildlife release."""
import argparse
import hashlib
import json
from pathlib import Path
import tempfile

from pipeline import build as release_build, common_names
from pipeline.build import digest, encode, search_grams, species_terms, validate
from pipeline.local import link


def enrich(source, taxonomy, output):
    validate(source)
    meta = json.loads((source / 'meta.json').read_bytes())
    if meta['sample'] or meta.get('baseline') or common_names.SOURCE in meta['sources']:
        raise ValueError('Expected a wildlife release without this common-name enrichment')
    manifest_path = meta['manifest']
    manifest = json.loads((source / manifest_path).read_bytes())
    species_files = set(manifest['species'].values())
    species_shards = {path: json.loads((source / path).read_bytes()) for path in species_files}
    taxa = {sid: species for shard in species_shards.values() for sid, species in shard.items()}
    published = common_names.add_common_names(taxa, taxonomy)
    pin = digest(taxonomy)
    code = [Path(__file__), Path(common_names.__file__), Path(release_build.__file__)]
    suffix = hashlib.sha256(encode([digest(source / 'meta.json'), pin, *map(digest, code)])).hexdigest()[:8]
    release = meta['release'] + '-n' + suffix
    meta['release'] = release
    meta['sources'][common_names.SOURCE] = published
    meta['inputs'][common_names.INPUT] = pin
    output.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output) as temp:
        staging = Path(temp) / release
        staging.mkdir()
        remaining = meta['hashes'].keys() - species_files - {manifest_path}
        for path, shard in species_shards.items():
            (staging / path).write_bytes(encode(shard))
        for shard in manifest['search']:
            path = shard['path']
            hits = json.loads((source / path).read_bytes())
            if any(hit['kind'] == 'species' for hit in hits):
                for hit in hits:
                    if hit['kind'] == 'species':
                        species = taxa[hit['id']]
                        hit.update(name=species['name'], terms=species_terms(species))
                (staging / path).write_bytes(encode(hits))
                shard['grams'] = search_grams(hits)
                remaining.remove(path)
        for name in sorted(remaining):
            if name.startswith(('trail-', 'geometry-')):
                records = json.loads((source / name).read_bytes())
                for record in records.values() if isinstance(records, dict) else records:
                    record['version'] = release
                (staging / name).write_bytes(encode(records))
            else:
                link(source / name, staging / name)
        (staging / manifest_path).write_bytes(encode(manifest))
        meta['hashes'] = {p.name: digest(p) for p in staging.iterdir()}
        (staging / 'meta.json').write_bytes(encode(meta))
        validate(staging)
        dest = output / release
        if dest.exists():
            validate(dest)
            if digest(dest / 'meta.json') != digest(staging / 'meta.json'):
                raise ValueError('Common names changed for an existing release')
        else:
            staging.rename(dest)
        pending = Path(temp) / 'current.json'
        pending.write_bytes(encode({'release': release}))
        pending.replace(output / 'current.json')
    animals = [s for s in taxa.values() if s['group'] in common_names.CLASSES]
    named = sum(s['name'] != s['scientific'] for s in animals)
    print(f'{release}: common display names for {named:,} of {len(animals):,} animal species', flush=True)
    return dest


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('--taxonomy', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    args = parser.parse_args()
    enrich(args.source, args.taxonomy, args.out)
