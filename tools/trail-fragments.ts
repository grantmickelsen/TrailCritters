import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { searchBucket } from '../src/search-bucket'
import { fold } from '../src/model'
import type { Box, Point } from '../src/model'

export type FragmentCandidate = { id: string; name: string; bounds: Box; length_m: number }

/** Distance from the longer trail, in meters, that still counts as the same path. */
export const fragmentTolerance = 25
/** Share of the shorter trail's length that must lie within the tolerance. */
export const fragmentCoverage = 0.95
const step = 5

/**
 * Finds trails that duplicate part of a longer trail with the same name, such
 * as a USGS segment the release kept apart from the OpenStreetMap route
 * because the two sources were drawn more than a few meters apart. Returns a
 * map from each fragment to the longest trail it follows.
 */
export function trailFragments(candidates: Iterable<FragmentCandidate>, lines: (id: string) => Point[][]) {
  const groups = new Map<string, FragmentCandidate[]>()
  for (const trail of candidates) {
    const key = fold(trail.name)
    if (!key) continue
    const group = groups.get(key)
    if (group) group.push(trail)
    else groups.set(key, [trail])
  }
  const parents: Record<string, string> = {}
  const cache = new Map<string, Point[][]>()
  const geometry = (id: string) => {
    let value = cache.get(id)
    if (!value) cache.set(id, value = lines(id))
    return value
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue
    group.sort((a, b) => b.length_m - a.length_m || a.id.localeCompare(b.id))
    for (let i = 1; i < group.length; i++) {
      const fragment = group[i]
      // The release merges USGS features into same-named trails only within 8 m.
      // OpenStreetMap entries stay as the release built them.
      if (!fragment.id.startsWith('usgs-')) continue
      for (let j = 0; j < i; j++) {
        const parent = group[j]
        if (parent.length_m <= fragment.length_m || !within(fragment.bounds, parent.bounds)) continue
        if (covered(geometry(fragment.id), geometry(parent.id))) {
          parents[fragment.id] = parents[parent.id] ?? parent.id
          break
        }
      }
    }
    cache.clear()
  }
  return parents
}

function within(inner: Box, outer: Box) {
  const lat = fragmentTolerance / 110540
  const lng = lat / Math.cos(((inner[1] + inner[3]) / 2) * Math.PI / 180)
  return inner[0] >= outer[0] - lng && inner[1] >= outer[1] - lat && inner[2] <= outer[2] + lng && inner[3] <= outer[3] + lat
}

/** True when nearly all of `fragment` lies within the tolerance of `parent`. */
export function covered(fragment: Point[][], parent: Point[][]) {
  const origin = fragment.find((line) => line.length)?.[0]
  if (!origin) return false
  const ky = 110540
  const kx = 111320 * Math.cos(origin[1] * Math.PI / 180)
  const project = ([x, y]: Point): Point => [(x - origin[0]) * kx, (y - origin[1]) * ky]
  const paths = fragment.map((line) => line.map(project))
  const reach = fragmentTolerance
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const [x, y] of paths.flat()) {
    minX = Math.min(minX, x - reach)
    minY = Math.min(minY, y - reach)
    maxX = Math.max(maxX, x + reach)
    maxY = Math.max(maxY, y + reach)
  }
  const segments: [number, number, number, number][] = []
  for (const line of parent) {
    let previous: Point | undefined
    for (const point of line) {
      const current = project(point)
      if (previous && Math.max(previous[0], current[0]) >= minX && Math.min(previous[0], current[0]) <= maxX
        && Math.max(previous[1], current[1]) >= minY && Math.min(previous[1], current[1]) <= maxY) {
        segments.push([previous[0], previous[1], current[0], current[1]])
      }
      previous = current
    }
  }
  if (!segments.length) return false
  const near = ([px, py]: Point) => segments.some(([ax, ay, bx, by]) => {
    const dx = bx - ax, dy = by - ay
    const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0
    return Math.hypot(px - ax - t * dx, py - ay - t * dy) <= reach
  })
  let total = 0, inside = 0
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1], [bx, by] = path[i]
      const length = Math.hypot(bx - ax, by - ay)
      const count = Math.max(1, Math.ceil(length / step))
      for (let s = 0; s < count; s++) {
        const t = (s + 0.5) / count
        total += length / count
        if (near([ax + (bx - ax) * t, ay + (by - ay) * t])) inside += length / count
      }
    }
  }
  return total > 0 && inside >= fragmentCoverage * total
}

/** Writes the fragment map in 64 buckets keyed like the search and guide indexes. */
export function writeTrailFragments(release: string, parents: Record<string, string>, output: string) {
  if (!Object.keys(parents).length) return undefined
  const buckets = Array.from({ length: 64 }, () => ({}) as Record<string, string>)
  for (const [id, parent] of Object.entries(parents).sort(([a], [b]) => a.localeCompare(b))) {
    buckets[searchBucket(id)][id] = parent
  }
  const dir = '/trail-fragments-v1/' + release
  const target = join(output, dir.slice(1))
  mkdirSync(target, { recursive: true })
  buckets.forEach((bucket, i) => writeFileSync(join(target, i + '.json'), JSON.stringify(bucket)))
  console.log('Trail fragments folded into longer same-named trails', Object.keys(parents).length)
  return dir
}
