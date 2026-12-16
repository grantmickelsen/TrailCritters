import { hikeName } from './featured-sightings'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import {
  contextBucket,
  contextBuckets,
  contextFlags,
  trailheads,
  type AreaContext,
  type ContextBucket,
  type Facility,
} from '../src/context'
import type { Basic, Trail } from '../src/model'

export const contextPath = '/trail-context-v2/'
export type TrailContextSource = {
  format: string
  release: string
  areas: AreaContext[]
  trails: Record<string, { a?: number; x?: Facility[] }>
}

/** The committed Overture context for a release, written by tools/overture/context.py. */
export function readContext(release: string, folder = 'context'): TrailContextSource | undefined {
  const path = join(folder, release + '.json.gz')
  if (!existsSync(path)) return
  const data: TrailContextSource = JSON.parse(gunzipSync(readFileSync(path)).toString('utf8'))
  if (data.format !== 'trailcritters-trail-context-v1' || data.release !== release) {
    throw Error('Overture context does not match release ' + release)
  }
  return data
}

export function contextFacilities(data: TrailContextSource | undefined) {
  const facilities: Record<string, Facility[]> = {}
  for (const [id, { x }] of Object.entries(data?.trails ?? {})) if (x?.length) facilities[id] = x
  return facilities
}

/**
 * Lists read one shared area table and a small bucket per trail for its area
 * and icons. Facility detail normally travels in the trail guide bundles; with
 * `detail` set, it is written to buckets of its own instead.
 */
export function writeTrailContext(data: TrailContextSource | undefined, output: string, detail = false) {
  if (!data) return undefined
  const buckets = Array.from({ length: contextBuckets }, (): ContextBucket => ({}))
  const details = Array.from({ length: contextBuckets }, () => ({}) as Record<string, Facility[]>)
  for (const [id, { a, x }] of Object.entries(data.trails)) {
    const b = contextBucket(id)
    const flags = contextFlags(x ?? [])
    if (a !== undefined || flags) buckets[b][id] = [a ?? -1, flags]
    if (x?.length) details[b][id] = x
  }
  const dir = contextPath + data.release
  const target = join(output, dir.slice(1))
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, 'areas.json'), JSON.stringify(data.areas))
  buckets.forEach((bucket, i) => writeFileSync(join(target, i + '.json'), JSON.stringify(bucket)))
  if (detail) details.forEach((part, i) => writeFileSync(join(target, 'detail-' + i + '.json'), JSON.stringify(part)))
  console.log('Overture trail context', Object.keys(data.trails).length, 'trails,', data.areas.length, 'areas',
    detail ? 'with separate facility detail' : 'with facilities in the guide bundles')
  return dir
}

const mile = 1609.344
export type FeaturedCandidate = Pick<Trail, 'id' | 'name' | 'anchor' | 'rich' | 'length_m'> & {
  visits: number
  species: number
  equipped: boolean
}
export const featuredCandidate = (t: Trail, facilities?: Facility[]): FeaturedCandidate => ({
  id: t.id, name: t.name, anchor: t.anchor, rich: t.rich, length_m: t.length_m,
  visits: t.visits ?? 0, species: t.rows.length,
  equipped: !!facilities && contextFlags(facilities) === 'ptw'
    && trailheads(t.lines, facilities).some(({ flags }) => flags === 'ptw'),
})

/**
 * Day hikes of 1 to 12 miles with a full wildlife guide, inside a named
 * protected area, with parking, a toilet and drinking water mapped at a trail
 * end. The most observer visits come first, one trail per area so the list
 * spans the state. Returns nothing when fewer than three qualify.
 */
export function featuredTrails(candidates: FeaturedCandidate[], data: TrailContextSource | undefined, limit = 24) {
  if (!data) return undefined
  const areas = new Set<number>()
  const chosen: Basic[] = []
  const eligible = candidates.filter((t) => {
    const context = data.trails[t.id]
    return context?.a !== undefined && hikeName(t.name) && t.rich && t.length_m >= mile && t.length_m <= 12 * mile
      && t.equipped
  })
  eligible.sort((a, b) => b.visits - a.visits || b.species - a.species || a.id.localeCompare(b.id))
  for (const t of eligible) {
    const a = data.trails[t.id].a!
    if (areas.has(a)) continue
    areas.add(a)
    chosen.push({ id: t.id, name: t.name, area: data.areas[a].name, anchor: t.anchor, rich: t.rich, count: t.species })
    if (chosen.length === limit) break
  }
  return chosen.length >= 3 ? chosen : undefined
}
