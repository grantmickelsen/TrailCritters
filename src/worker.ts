import { json, manifest, parentTrail } from './data'
import type { Manifest } from './data'
import { postingBytes } from './posting-bytes'
import { nearbyGroups, placeAsset, placeQuery } from './place-search'
import type { PlaceIndex } from './place-search'
import { searchBucket } from './search-bucket'
import { center, distance, fold, fresh, intersects, overlaps, score } from './model'
import type { Box, Hit, Meta, Posting, Species, Weather } from './model'

type Job = {
  token: number
  meta: Pick<Meta, 'release' | 'manifest' | 'searchLookup' | 'trailFragments'>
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

const contains = (view: Box, bounds: Box) =>
  view[0] <= bounds[0] && view[1] <= bounds[1] && view[2] >= bounds[2] && view[3] >= bounds[3]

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
    const index = await manifest(meta)
    const shards = (index.postings[id] ?? []).filter((s) => all || overlaps(view, s.bounds))
    const rows = (await Promise.all(shards.map(s => postingRows(id, s)))).flat()
    return [...new Map(rows.map((t) => [t.id, t])).values()].filter((t) => all || intersects(t, view))
  }
  async function hasVisibleTrail(item: Hit) {
    // Each area encloses at least one complete trail. A partial overlap still
    // needs a geometry check, since those areas are rounded to whole degrees.
    if (item.areas.some(area => contains(view, area))) return true
    if (!item.areas.some(area => overlaps(view, area))) return false
    const index = await manifest(meta)
    if (latestSearch !== job.token) return false
    const shards = (index.postings[item.id] ?? []).filter(shard => overlaps(view, shard.bounds))
    if (shards.some(shard => contains(view, shard.bounds))) return true
    const matches = await Promise.all(shards.map(async shard => {
      const rows = await postingRows(item.id, shard)
      return latestSearch === job.token && rows.some(row => intersects(row, view))
    }))
    return matches.some(Boolean)
  }
  async function textSearch(q: string): Promise<Hit[]> {
    if (!q) return []
    if (meta.searchLookup && q.length < 3) {
      await new Promise(resolve => setTimeout(resolve, 150))
      if (latestSearch !== job.token) return []
    }
    let paths: string[]
    if (meta.searchLookup) {
      const grams = [...new Set([q.slice(0, 4), q.slice(-4)])]
      const matches = await Promise.all(grams.map(async (gram) => {
        const bucket = await json<Record<string, string[]>>(meta.searchLookup + '/' + searchBucket(gram) + '.json')
        return bucket[gram] ?? []
      }))
      paths = matches[0].filter(path => matches.length === 1 || matches[1].includes(path))
    } else {
      const index = await manifest(meta)
      const grams = Array.from({ length: Math.max(0, q.length - 2) }, (_, i) => q.slice(i, i + 3))
      paths = index.search.filter(p => grams.every(g => p.grams.includes(g))).map(p => p.path)
    }
    if (latestSearch !== job.token) return []
    const batches = await Promise.all(paths.map(path => get<Hit[]>(path)))
    if (latestSearch !== job.token) return []
    type Match = { item: Hit; tier: number; priority: number }
    const sort = (a: Match, b: Match) =>
      a.tier - b.tier ||
      a.priority - b.priority ||
      a.item.name.localeCompare(b.item.name) ||
      a.item.id.localeCompare(b.item.id)
    // Keep spare trail matches when duplicate pieces may fold into one trail.
    const window = meta.trailFragments ? 10 : 5
    let trails: Match[] = []
    const wildlife: Match[] = []
    for (const batch of batches) {
      for (const item of batch) {
        let tier = 3
        for (const term of item.terms) {
          if (term === q) {
            tier = 0
            break
          }
          if (term.startsWith(q) || term.includes(' ' + q)) tier = 1
          else if (tier > 2 && term.includes(q)) tier = 2
        }
        if (tier === 3) continue
        if (item.kind === 'species') {
          wildlife.push({ item, tier, priority: 1 })
          continue
        }
        if (trails.length === window && tier > trails[window - 1].tier) continue
        const match = { item, tier, priority: distance(origin, [[item.anchor]]) }
        if (trails.length === window && sort(match, trails[window - 1]) >= 0) continue
        trails.push(match)
        trails.sort(sort)
        if (trails.length > window) trails.pop()
      }
    }
    // A duplicate USGS piece of a trail opens that trail, so list it once.
    const parents = await Promise.all(trails.map(({ item }) => parentTrail(meta, item.id)))
    if (latestSearch !== job.token) return []
    const listed = new Set<string>()
    trails = trails.flatMap((match, i) => {
      if (listed.has(parents[i])) return []
      listed.add(parents[i])
      return [parents[i] === match.item.id ? match : { ...match, item: { ...match.item, id: parents[i] } }]
    }).slice(0, 5)
    if (wildlife.length < 2) return [...trails, ...wildlife].map(({ item }) => item)
    wildlife.sort(sort)
    const top: Match[] = []
    for (const candidate of wildlife) {
      if (latestSearch !== job.token) return []
      if (top.length >= 5 && candidate.tier > top[4].tier) break
      if (await hasVisibleTrail(candidate.item).catch(() => false)) candidate.priority = 0
      top.push(candidate)
      top.sort(sort)
      if (top.length > 5) top.pop()
      if (top.length === 5 && top[4].priority === 0) break
    }
    return [...trails, ...top].map((x) => x.item)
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
  const index = await manifest(meta)
  const occupied = index.postings[species.id]?.length > 0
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
