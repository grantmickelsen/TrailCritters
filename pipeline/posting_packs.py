"""Store gzip-compressed posting shards in bounded, range-readable static assets."""
import gzip
import re


POSTING_PACK_LIMIT = 8 * 1024**2
OBSERVATION_LINK = re.compile(rb'("reference":)"(?:[^"\\]|\\.)*"')


def pack_postings(source, target, postings):
    names = {item['path'] for entries in postings.values() for item in entries}
    if any(not name.endswith('.json') for name in names):
        raise ValueError('Expected unpacked JSON species postings')
    ranges, pack = {}, bytearray()
    pack_id = 0
    for name in sorted(names):
        payload = (source/name).read_bytes()
        payload = OBSERVATION_LINK.sub(rb'\g<1>null', payload)
        encoded = gzip.compress(payload, compresslevel=2, mtime=0)
        if len(encoded) > POSTING_PACK_LIMIT:
            raise ValueError(f'Individual posting shard exceeds pack size: {name}')
        if len(pack) + len(encoded) > POSTING_PACK_LIMIT:
            (target/f'posting-pack-{pack_id}.bin').write_bytes(pack)
            pack_id += 1
            pack.clear()
        ranges[name] = dict(path=f'posting-pack-{pack_id}.bin', range=[len(pack), len(encoded)])
        pack.extend(encoded)
    if pack:
        (target/f'posting-pack-{pack_id}.bin').write_bytes(pack)
    for entries in postings.values():
        for item in entries:
            item.update(ranges[item['path']])
    return names, pack_id + bool(pack)
