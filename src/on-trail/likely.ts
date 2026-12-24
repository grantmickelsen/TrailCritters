import type { ScoredReport } from '../app-helpers'
import { nearestOnLines } from './route'
import { leads } from '../species-list'
import type { Point, ReportArea } from '../model'

/** Section counts cover reports within 100 m of a stretch, so a hiker that close is on it. */
const stretchMeters = 100
export function currentStretch(areas: ReportArea[], point: Point | undefined) {
  if (!point) return undefined
  let best: { area: ReportArea; offset: number } | undefined
  for (const area of areas) {
    const offset = nearestOnLines(point, area.lines)?.offset ?? Infinity
    if (offset <= stretchMeters && (!best || offset < best.offset)) best = { area, offset }
  }
  return best?.area
}

/**
 * Animals to look for right now: those reported on this stretch first, then
 * the rest of the trail, each by how often it is recorded at this season and
 * time of day.
 */
export function likelyHere(rows: ScoredReport[], stretch: ReportArea | undefined, count = 6) {
  return rows.filter((row) => row.s && leads(row.s.group) && row.value > 0)
    .map((row) => ({ ...row, onStretch: !!stretch && Object.hasOwn(stretch.reports, row.species_id) }))
    .sort((a, b) => Number(b.onStretch) - Number(a.onStretch) || b.value - a.value || a.species_id.localeCompare(b.species_id))
    .slice(0, count)
}
