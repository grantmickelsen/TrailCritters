import { json, manifest, manifestEntry, parentTrail } from './data'
import type { Manifest } from './data'
import { rankSearch, searchEntries, type CompactSearch, type Entry } from './release-index'
import { postingBytes } from './posting-bytes'
import { nearbyGroups, placeAsset, placeQuery } from './place-search'
import type { PlaceIndex } from './place-search'
import { center, distance, fold, fresh, intersects, overlaps, score } from './model'
import type { Box, Hit, Meta, Posting, Species, Weather } from './model'

type Job = {
  token: number
  meta: Pick<Meta, 'release' | 'manifest' | 'manifestParts' | 'manifestKinds' | 'searchIndex' | 'trailFragments'>
  view: Box
  query?: string
  species?: Species
  weather: Weather
  now: number
  nearest?: boolean
}
let latestSearch = 0
type PostingShard = Posting[] | Record<string, Posting[]>
type PostingRef = Manifest['postings'][string][number]
const postingCache = new Map<string, Promise<PostingShard>>()
const searchIndexes = new Map<string, Promise<Entry[]>>()

/** The compact search index, downloaded once per release and searched here on every keystroke. */
function loadSearchIndex(url: string) {
  let entries = searchIndexes.get(url)
  if (!entries) {
    entries = json<CompactSearch>(url).then(searchEntries).catch((error) => {
      searchIndexes.delete(url)
      throw error
    })
    searchIndexes.set(url, entries)
  }
  return entries
}
const placeIndexes = new Map<string, Promise<PlaceIndex>>()
let placeKeys: Promise<Set<string>> | undefined

function loadPlaceKeys() {
  return placeKeys ??= placeAsset<string[]>('places').then(keys => new Set(keys)).catch((error) => {
    placeKeys = undefined
    throw error
  })
}

function loadPlaceIndex(release: string) {
  let index = placeIndexes.get(release)
  if (!index) {
    index = placeAsset<PlaceIndex>(release).catch((error) => {
      placeIndexes.delete(release)
      throw error
    })
    placeIndexes.set(release, index)
  }
  return index
}

async function searchPlaces(query: string, release: string) {
  const place = placeQuery(query)
  if (!place || !(await loadPlaceKeys()).has(place)) return []
  return nearbyGroups(await loadPlaceIndex(release), place)
}

function packedPosting(url: string, [offset, length]: [number, number]) {
  const key = `${url}:${offset}:${length}`
  if (!postingCache.has(key)) {
    const task = (async () => {
      const bytes = await postingBytes(url, offset, length)
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
      return (await new Response(stream).json()) as PostingShard
    })().catch((error) => { postingCache.delete(key); throw error })
    postingCache.set(key, task)
    if (postingCache.size > 120) postingCache.delete(postingCache.keys().next().value!)
  }
  return postingCache.get(key)!
}

async function run(job: Job) {
  const { meta, view, query, species, now, weather } = job
  const base = new URL('/data/' + meta.release + '/', self.location.origin)
  const get = <T>(name: string) => json<T>(new URL(name, base).href)
  const origin = center(view)
  async function postingRows(id: string, shard: PostingRef) {
    const file = await (shard.range
      ? packedPosting(new URL(shard.path, base).href, shard.range)
      : get<PostingShard>(shard.path))
    return Array.isArray(file) ? file : (file[id] ?? [])
  }
  async function postings(id: string, all = false) {
    const shards = ((await manifestEntry(meta, 'postings', id)) ?? []).filter((s) => all || overlaps(view, s.bounds))
    const rows = (await Promise.all(shards.map(s => postingRows(id, s)))).flat()
    return [...new Map(rows.map((t) => [t.id, t])).values()].filter((t) => all || intersects(t, view))
  }
  /** Search entries from the release's own search shards, for builds without the compact index. */
  async function shardEntries(): Promise<Entry[]> {
    const index = await manifest(meta)
    const batches = await Promise.all(index.search.map(p => get<Hit[]>(p.path)))
    return batches.flat().map((hit) => ({ hit, terms: hit.terms }))
  }
  async function textSearch(q: string): Promise<Hit[]> {
    if (!q) return []
    const entries = await (meta.searchIndex ? loadSearchIndex(meta.searchIndex) : shardEntries())
    if (latestSearch !== job.token) return []
    // The compact index already points duplicate trail pieces at their trail;
    // release shards keep spare matches so pieces can fold into one result.
    const folding = !meta.searchIndex && !!meta.trailFragments
    const ranked = rankSearch(entries, q, view, origin, folding ? 10 : 5)
    let trails = ranked.filter(hit => hit.kind === 'trail')
    const wildlife = ranked.filter(hit => hit.kind === 'species')
    if (folding) {
      const parents = await Promise.all(trails.map(hit => parentTrail(meta, hit.id)))
      if (latestSearch !== job.token) return []
      const listed = new Set<string>()
      trails = trails.flatMap((hit, i) => {
        if (listed.has(parents[i])) return []
        listed.add(parents[i])
        return [parents[i] === hit.id ? hit : { ...hit, id: parents[i] }]
      }).slice(0, 5)
    }
    return [...trails, ...wildlife]
  }
  if (query !== undefined) {
    latestSearch = job.token
    const [hits, nearby] = await Promise.all([
      textSearch(fold(query)),
      searchPlaces(query, meta.release).catch(() => undefined),
    ])
    const nearbyIds = new Set(nearby?.flatMap(group => group.trails.map(trail => trail.id)))
    return { hits: hits.filter(hit => hit.kind !== 'trail' || !nearbyIds.has(hit.id)), nearby }
  }
  if (!species) return []
  async function distinctTrails<T extends { id: string }>(sorted: T[], limit: number) {
    const ids = new Set(sorted.map((row) => row.id))
    const shown: T[] = []
    for (let start = 0; start < sorted.length && shown.length < limit; start += 16) {
      const batch = sorted.slice(start, start + 16)
      const parents = await Promise.all(batch.map((row) => parentTrail(meta, row.id)))
      batch.forEach((row, i) => {
        // A duplicate USGS piece listed beside its own trail would show one place twice.
        if (shown.length < limit && (parents[i] === row.id || !ids.has(parents[i]))) shown.push(row)
      })
    }
    return shown
  }
  const occupied = ((await manifestEntry(meta, 'postings', species.id)) ?? []).length > 0
  const candidates = await postings(species.id, job.nearest)
  if (job.nearest)
    return distinctTrails(candidates.map(row => ({ id: row.id, row, meters: distance(origin, row.lines) }))
      .sort((a, b) => a.meters - b.meters || a.row.id.localeCompare(b.row.id)), 3)
      .then((nearest) => nearest.map(({ row }) => row))
  const included = candidates.length > 0 && candidates.every((t) => fresh(weather, t.anchor, now))
  const rows = candidates.map((t) => ({
    ...t,
    value: score(t.base, species, t, now, included ? fresh(weather, t.anchor, now) : undefined),
  }))
  rows.sort((a, b) => b.value - a.value || b.k - a.k || a.id.localeCompare(b.id))
  return { included, occupied, rows: await distinctTrails(rows, 8), matching: rows.map((r) => r.id) }
}
self.onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    self.postMessage({ token: data.token, result: await run(data) })
  } catch {
    self.postMessage({ token: data.token, error: true })
  }
}
