import type { Guide, HikeOption, Point } from '../model'
import type { Facility } from '../context'
import { hikePath, kindOf, meters, type HikePath } from './route'

/** The walk chosen on the trail page. */
export type Plan = {
  guide: Guide
  name: string
  /** The route option it follows, if one was chosen. */
  optionId?: string
  lines: Point[][]
  path: HikePath
  terrainId: string
  /** Every terrain grid worth saving for offline: the trail's, and its hike's when it has route options. */
  terrainIds: string[]
}

/** The trail as one walk, or the route option chosen for it. */
export function makePlan(guide: Guide, option?: HikeOption): Plan | undefined {
  const { trail } = guide, { hike } = trail
  const terrainIds = hike && hike.id !== trail.id ? [trail.id, hike.id] : [trail.id]
  if (!hike || !option) {
    const path = hikePath(trail.lines)
    return path && { guide, name: trail.name, lines: trail.lines, path, terrainId: trail.id, terrainIds }
  }
  const keys = option.steps.map((step) => step.replace(/^-/, ''))
  const points = option.steps.flatMap((step, i) => {
    const { line } = hike.segments[keys[i]]
    const walked = step.startsWith('-') ? [...line].reverse() : line
    return i ? walked.slice(1) : walked
  })
  const used = new Set(keys), closed = kindOf(points) === 'loop'
  // A section walked twice is the stem to a loop: the walk has to begin at its foot.
  const kind = closed ? (used.size < keys.length ? 'lollipop' : 'loop') : 'line'
  return {
    guide, name: hike.title + ' · ' + option.title, optionId: option.id, lines: [...used].map((key) => hike.segments[key].line),
    path: { points, kind, whole: true }, terrainId: hike.id, terrainIds,
  }
}

/** Whether to begin at the far end: the one the hiker is at, or else the one with parking, or with more facilities. */
export function startsAtFarEnd({ kind, points }: HikePath, facilities: Facility[] = [], here?: Point) {
  if (kind !== 'line') return false
  const near = points[0], far = points[points.length - 1]
  const closest = (from: Point[]) => [near, far].map((end) => Math.min(...from.map((point) => meters(point, end))))
  for (const from of [here ? [here] : [], facilities.filter(({ k }) => k === 'parking').map(({ c }) => c)]) {
    const [a, b] = closest(from)
    if (Math.min(a, b) < 2000 && a !== b) return b < a
  }
  const around = (end: Point) => facilities.filter(({ c }) => meters(c, end) < 400).length
  return around(far) > around(near)
}
