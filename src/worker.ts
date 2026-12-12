import { json, manifest } from './data'
import { center, distance, fold, fresh, intersects, overlaps, score } from './model'
import type { Box, Hit, Meta, Posting, Species, Weather } from './model'

type Job = {
  token: number
  meta: Pick<Meta, 'release' | 'manifest'>
  view: Box
  query?: string
  species?: Species
  weather: Weather
  now: number
  nearest?: boolean
}
async function run(job: Job) {
  const { meta, view, query, species, now, weather } = job
  const base = new URL('/data/' + meta.release + '/', self.location.origin)
  const get = <T>(name: string) => json<T>(new URL(name, base).href)
  const index = await manifest(meta)
  const origin = center(view)
  async function postings(id: string, all = false) {
    const shards = (index.postings[id] ?? []).filter((s) => all || overlaps(view, s.bounds))
    const rows = (await Promise.all(shards.map((s) => get<Posting[]>(s.path)))).flat()
    return [...new Map(rows.map((t) => [t.id, t])).values()].filter((t) => all || intersects(t, view))
  }
  if (query !== undefined) {
    const q = fold(query)
    if (!q) return []
    const grams = Array.from({ length: Math.max(0, q.length - 2) }, (_, i) => q.slice(i, i + 3))
    const parts = index.search.filter((p) => grams.every(g => p.grams.includes(g)))
    const batches = await Promise.all(parts.map((p) => get<Hit[]>(p.path)))
    type Match = { item: Hit; tier: number; priority: number }
    const sort = (a: Match, b: Match) =>
      a.tier - b.tier ||
      a.priority - b.priority ||
      a.item.name.localeCompare(b.item.name) ||
      a.item.id.localeCompare(b.item.id)
    const trails: Match[] = []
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
        if (trails.length === 5 && tier > trails[4].tier) continue
        const match = { item, tier, priority: distance(origin, [[item.anchor]]) }
        if (trails.length === 5 && sort(match, trails[4]) >= 0) continue
        trails.push(match)
        trails.sort(sort)
        if (trails.length > 5) trails.pop()
      }
    }
    wildlife.sort(sort)
    const top: Match[] = []
    for (const candidate of wildlife) {
      if (top.length >= 5 && candidate.tier > top[4].tier) break
      if (
        candidate.item.areas.some((b) => overlaps(view, b)) &&
        (await postings(candidate.item.id)).length
      )
        candidate.priority = 0
      top.push(candidate)
      top.sort(sort)
      if (top.length > 5) top.pop()
      if (top.length === 5 && top[4].priority === 0) break
    }
    return [...trails, ...top].map((x) => x.item)
  }
  if (!species) return []
  const occupied = index.postings[species.id]?.length > 0
  const candidates = await postings(species.id, job.nearest)
  if (job.nearest)
    return candidates.map(row => ({ row, meters: distance(origin, row.lines) }))
      .sort((a, b) => a.meters - b.meters || a.row.id.localeCompare(b.row.id))
      .slice(0, 3)
      .map(({ row }) => row)
  const included = candidates.length > 0 && candidates.every((t) => fresh(weather, t.anchor, now))
  const rows = candidates.map((t) => ({
    ...t,
    value: score(t.base, species, t, now, included ? fresh(weather, t.anchor, now) : undefined),
  }))
  rows.sort((a, b) => b.value - a.value || b.k - a.k || a.id.localeCompare(b.id))
  return { included, occupied, rows: rows.slice(0, 8), matching: rows.map((r) => r.id) }
}
self.onmessage = async ({ data }: MessageEvent<Job>) => {
  try {
    self.postMessage({ token: data.token, result: await run(data) })
  } catch {
    self.postMessage({ token: data.token, error: true })
  }
}
