// Small, content-addressed lookups written beside a release at build time, so
// the first visit, first search and first species page don't wait on the
// release's 6 MB manifest or its 480 KB file hash list. Release files stay
// untouched: they are checked against those hashes before publication.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fold, type Box, type Meta } from '../src/model'
import { manifestBucket, manifestBuckets, type CompactSearch, type CompactTrail } from '../src/release-index'
import { searchBucket } from '../src/search-bucket'
import type { NameFix } from '../src/species-names'
import type { SpeciesPhotos } from './species-photos'

const hash = (...parts: string[]) => {
  const digest = createHash('sha256')
  for (const part of parts) digest.update(part)
  return digest.digest('hex').slice(0, 12)
}
function write(output: string, path: string, files: Record<string, string>) {
  const target = join(output, path.slice(1))
  mkdirSync(target, { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(target, name), text)
}
const read = <T>(dir: string, path: string): T => JSON.parse(readFileSync(join(dir, path), 'utf8'))

/** meta.json without its file hashes, which only publication checks read, and where it is served. */
export function clientMetaFile(release: string, data: string) {
  const { hashes: _, ...meta } = read<Meta & { hashes: unknown }>(join(data, release), 'meta.json')
  const text = JSON.stringify(meta)
  return { path: `/client-meta-v1/${release}/${hash(text)}/meta.json`, text }
}
export function writeClientMeta(release: string, data: string, output: string) {
  const { path, text } = clientMetaFile(release, data)
  write(output, path.slice(0, -'/meta.json'.length), { 'meta.json': text })
  return path
}

/**
 * The manifest's id lookups split into buckets by id, one small file per kind
 * and bucket. The old search shard list is left out: search has its own index.
 */
export function writeManifestParts(release: string, data: string, output: string) {
  const source = join(data, release)
  const manifest = read<Record<string, unknown>>(source, read<Meta>(source, 'meta.json').manifest)
  const files: Record<string, string> = {}
  const kinds: string[] = []
  for (const [kind, lookup] of Object.entries(manifest)) {
    if (kind === 'search' || !lookup || typeof lookup !== 'object' || Array.isArray(lookup)) continue
    kinds.push(kind)
    const buckets = Array.from({ length: manifestBuckets }, () => Object.create(null) as Record<string, unknown>)
    for (const [id, value] of Object.entries(lookup)) buckets[manifestBucket(id)][id] = value
    buckets.forEach((bucket, i) => (files[`${kind}-${i}.json`] = JSON.stringify(bucket)))
  }
  const path = `/manifest-v1/${release}/${hash(...Object.keys(files).sort().map((name) => name + files[name]))}`
  write(output, path, files)
  return { manifestParts: path, manifestKinds: kinds.sort() }
}

type Item = { id: string; kind: string; name: string; terms: string[]; area?: string; anchor?: [number, number];
  areas?: Box[]; group?: string; thumbnail?: string }

/**
 * Compact search records and substring lookups. Selective queries fetch only
 * the relevant parts. Broad queries can still read the whole index once.
 * Trails carry length and record counts so stubs rank below real hikes, and
 * duplicate pieces of a trail point at that trail.
 */
export function writeSearchIndex(
  release: string,
  data: string,
  output: string,
  trails: Map<string, { length_m: number; count: number }>,
  fragments: Record<string, string> = {},
  fixes = new Map<string, NameFix>(),
  reviewed?: SpeciesPhotos,
) {
  const source = join(data, release)
  const manifest = read<{ search: { path: string }[] }>(source, read<Meta>(source, 'meta.json').manifest)
  const index: CompactSearch = { areas: [], trails: [], species: [] }
  const areas = new Map<string, number>()
  const extra = (name: string, terms: Iterable<string>) => [...new Set(terms)].filter((t) => t && t !== fold(name)).sort()
  for (const { path } of manifest.search) {
    for (const item of read<Item[]>(source, path)) {
      if (item.kind === 'species') {
        const fix = fixes.get(item.id)
        const name = fix?.name ?? item.name
        const terms = fix ? [...item.terms, ...[fix.name, fix.scientific, ...fix.aliases].map(fold)] : item.terms
        const thumbnail = reviewed ? (reviewed.photos.has(item.id) ? `photo-${item.id}.webp` : '') : item.thumbnail ?? ''
        index.species.push([item.id, name, fix?.group ?? item.group ?? '', thumbnail, item.areas ?? [], extra(name, terms)])
        continue
      }
      const id = fragments[item.id] ?? item.id
      const stats = trails.get(id) ?? trails.get(item.id)
      const area = item.area ?? ''
      if (!areas.has(area)) areas.set(area, areas.size)
      const [lon, lat] = item.anchor ?? [0, 0]
      index.trails.push([id, item.name, areas.get(area)!, Math.round(lon * 1e4) / 1e4, Math.round(lat * 1e4) / 1e4,
        Math.round(stats?.length_m ?? 0), stats?.count ?? 0, extra(item.name, item.terms)])
    }
  }
  if (!index.trails.length) throw Error('Search index has no trails')
  index.areas = [...areas.keys()]
  index.trails.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))
  index.species.sort((a, b) => a[0].localeCompare(b[0]))
  const text = JSON.stringify(index)
  const files: Record<string, string> = { 'index.json': text }
  const lookup = Array.from({ length: 64 }, () => new Map<string, number[]>())
  let part = 0
  function writePart(trails: CompactSearch['trails'], species: CompactSearch['species']) {
    const grams = new Set<string>()
    for (const [name, terms] of [
      ...trails.map(row => [row[1], row[7]] as const),
      ...species.map(row => [row[1], row[5]] as const),
    ]) {
      for (const term of [fold(name), ...terms]) {
        for (let length = 2; length <= 4; length++) {
          for (let start = 0; start + length <= term.length; start++) grams.add(term.slice(start, start + length))
        }
      }
    }
    for (const gram of grams) {
      const bucket = lookup[searchBucket(gram)]
      const hits = bucket.get(gram)
      if (hits) hits.push(part)
      else bucket.set(gram, [part])
    }
    const localAreas = new Map<number, number>()
    const rows = trails.map(([id, name, area, ...rest]): CompactTrail => {
      if (!localAreas.has(area)) localAreas.set(area, localAreas.size)
      return [id, name, localAreas.get(area)!, ...rest]
    })
    files[`part-${part++}.json`] = JSON.stringify({
      areas: [...localAreas.keys()].map(i => index.areas[i]), trails: rows, species,
    })
  }
  // Keep related names in the same part, irrespective of the source's id order.
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
  const namedTrails = index.trails.map(row => ({ row, name: fold(row[1]) })).sort(byName)
  const namedSpecies = index.species.map(row => ({ row, name: fold(row[1]) })).sort(byName)
  const partSize = 384
  for (let i = 0; i < namedTrails.length; i += partSize) writePart(namedTrails.slice(i, i + partSize).map(x => x.row), [])
  for (let i = 0; i < namedSpecies.length; i += partSize) writePart([], namedSpecies.slice(i, i + partSize).map(x => x.row))
  lookup.forEach((bucket, i) => { files[`lookup-${i}.json`] = JSON.stringify(Object.fromEntries(bucket)) })
  const path = `/search-v3/${release}/${hash(...Object.entries(files).flat())}`
  write(output, path, files)
  return path + '/index.json'
}
