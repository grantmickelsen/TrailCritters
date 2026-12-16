import { bundledFacilities, json } from './data'
import { distance } from './model'
import type { Meta, Point } from './model'

// Overture Maps context for a trail: the protected area it lies in and the
// trailhead facilities mapped near it. Built by tools/overture/context.py.
export type AreaContext = { name: string; class: string; aka?: string[]; link?: string }
export type Facility = {
  k: 'parking' | 'toilet' | 'water' | 'kiosk'
  c: Point
  /** Within 400 m of a trail end. */
  a?: 1
  name?: string
  /** Footprint outline, longitude and latitude. */
  g?: Point[]
  s?: 'paved' | 'gravel' | 'dirt'
  /** Spaces, low and high. Equal when the lot is tagged with a capacity. */
  n?: [number, number]
  t?: 'outhouse' | 'restroom' | 'portable'
}
/** Area index into areas.json, or -1, and the trailhead flags. Trails with neither are left out. */
export type ContextBucket = Record<string, [area: number, flags: string]>
export const contextBuckets = 256

/** The same string hash as search buckets, spread over more, smaller files. */
export function contextBucket(id: string) {
  let hash = 0
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) | 0
  return hash & (contextBuckets - 1)
}
export type TrailContext = { area?: AreaContext; flags: string }

const order = ['parking', 'toilet', 'water'] as const
const letter = { parking: 'p', toilet: 't', water: 'w' } as const

/** One letter for each kind of facility mapped at a trail end: p, t and w. */
export function contextFlags(facilities: Facility[]) {
  return order
    .filter((kind) => facilities.some((f) => f.k === kind && f.a))
    .map((kind) => letter[kind])
    .join('')
}

// A line end this close to another line is a junction, not a trail end. Pieces
// of one trail can be up to 50 m apart where the catalog joined them.
const junctionMeters = 50
// A piece lying alongside a longer line (or an earlier one as long) for its
// whole length is a copy of it, not a branch.
const besideMeters = 40
// The same projected distance and tolerance as the Overture context build.
const startMeters = 400

/**
 * Where a trail can actually be started: line ends that don't meet another
 * line. Stored trails are often several lines whose ends stop a few meters
 * short of each other, or carry short copies beside the main line, and
 * counting every line end made a 2.4-mile trail look like it had 8 ends.
 */
export function trailEnds(lines: Point[][]): Point[] {
  const kept = lines.filter((line) => line.length > 1)
  if (!kept.length) return []
  const lat = kept[0][0][1] * (Math.PI / 180)
  const mx = 111320 * Math.cos(lat), my = 110540
  const xy = kept.map((line) => line.map(([x, y]) => [x * mx, y * my] as const))
  const length = xy.map((line) => line.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - line[i][0], y - line[i][1]), 0))
  const gap = ([px, py]: readonly [number, number], line: (readonly [number, number])[]) => {
    let best = Infinity
    for (let i = 1; i < line.length; i++) {
      const [ax, ay] = line[i - 1], [bx, by] = line[i]
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy
      const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0
      best = Math.min(best, Math.hypot(ax + t * dx - px, ay + t * dy - py))
    }
    return best
  }
  const main = xy.map((line, i) => !line.every((point) => xy.some((other, j) => j !== i
    && (length[j] > length[i] || (length[j] === length[i] && j < i)) && gap(point, other) <= besideMeters)))
  const ends: Point[] = []
  xy.forEach((line, i) => {
    if (!main[i]) return
    const [first, last] = [line[0], line[line.length - 1]]
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= junctionMeters) return // a loop
    for (const [k, point] of [first, last].entries()) {
      if (xy.some((other, j) => j !== i && main[j] && gap(point, other) <= junctionMeters)) continue
      ends.push(k ? kept[i][kept[i].length - 1] : kept[i][0])
    }
  })
  return ends
}

const compass = ['East', 'Northeast', 'North', 'Northwest', 'West', 'Southwest', 'South', 'Southeast']

/**
 * Group mapped amenities by the trail end they are near. Amenities the
 * context build placed near a trail but more than 400 m from any real end,
 * such as at a junction partway along, are listed as along the trail.
 */
export function trailheads(lines: Point[][], facilities: Facility[]) {
  const mapped = facilities.filter(({ a, k }) => a && k !== 'kiosk')
  if (!mapped.length) return []
  let ends = trailEnds(lines)
  // A loop has no ends; describe it by its start.
  if (!ends.length) {
    const longest = lines.reduce((a, b) => (b.length > a.length ? b : a), [] as Point[])
    if (longest.length) ends = [longest[0]]
  }
  const groups = ends.map((point) => ({ point, facilities: [] as Facility[] }))
  const along: Facility[] = []
  for (const facility of mapped) {
    let closest: typeof groups[number] | undefined
    let best = Infinity
    for (const end of groups) {
      const meters = distance(facility.c, [[end.point]])
      if (meters < best) [best, closest] = [meters, end]
    }
    if (closest && best <= startMeters) closest.facilities.push(facility)
    else along.push(facility)
  }
  // Two ends are named by the axis that best separates them; more by compass direction from the middle.
  const [first, second] = ends
  const northSouth = !!second && Math.abs(second[1] - first[1]) >
    Math.abs(second[0] - first[0]) * Math.cos(first[1] * Math.PI / 180)
  const axis = northSouth ? 1 : 0
  groups.sort((a, b) => a.point[axis] - b.point[axis] || a.point[1 - axis] - b.point[1 - axis])
  const cx = ends.reduce((sum, p) => sum + p[0], 0) / ends.length
  const cy = ends.reduce((sum, p) => sum + p[1], 0) / ends.length
  const direction = ([x, y]: Point) => {
    const angle = Math.atan2(y - cy, (x - cx) * Math.cos(cy * Math.PI / 180))
    return compass[(Math.round(angle / (Math.PI / 4)) + 8) % 8]
  }
  const named = groups.map(({ point, facilities }, i) => ({
    name: groups.length === 1 ? 'Trailhead' : groups.length === 2
      ? (northSouth ? ['South end', 'North end'] : ['West end', 'East end'])[i]
      : direction(point) + ' end',
    facilities,
  }))
  // With two ends, "no amenities here" tells a hiker which end not to start
  // from. With more, list only the ends that have something mapped.
  const shown = groups.length > 2 ? named.filter(({ facilities }) => facilities.length) : named
  const result = shown.map(({ name, facilities }, i) => {
    const same = shown.filter((end) => end.name === name).length
    const nth = shown.slice(0, i + 1).filter((end) => end.name === name).length
    return { name: same > 1 ? `${name} ${nth}` : name, flags: contextFlags(facilities), facilities }
  })
  if (along.length) result.push({ name: 'Along the trail', flags: contextFlags(along), facilities: along })
  return result
}

export function spacesLabel([low, high]: [number, number]) {
  if (low === high) return low === 1 ? '1 space' : low + ' spaces'
  // Footprints only support a rough range, so round it outward.
  const round = (n: number, up: boolean) => {
    const step = n < 20 ? 5 : n < 100 ? 10 : 50
    return Math.max(step, (up ? Math.ceil(n / step) : Math.floor(n / step)) * step)
  }
  const a = round(low, false),
    b = round(high, true)
  return a >= b ? 'about ' + a + ' spaces' : 'about ' + a + '–' + b + ' spaces'
}

export function facilityLabel(f: Facility) {
  if (f.k === 'parking') {
    return ['Parking', f.n && spacesLabel(f.n), f.s].filter(Boolean).join(' · ')
  }
  if (f.k === 'toilet') {
    return f.t === 'restroom' ? 'Restroom' : f.t === 'portable' ? 'Portable toilet' : 'Outhouse'
  }
  if (f.k === 'water') return 'Drinking water'
  return f.name ? f.name + ' · Information board' : 'Information board'
}

const kindOf = { p: 'parking', t: 'toilet', w: 'water' } as const
const plural = { parking: 'parking lots', toilet: 'toilets', water: 'water taps' } as const

/**
 * What a trailhead chip stands for, in the 3D view's hover wording: one line
 * per mapped facility, led by a count when there is more than one.
 */
export function chipDetail(flag: keyof typeof kindOf, facilities: Facility[]) {
  const kind = kindOf[flag]
  const lines = facilities.filter((f) => f.k === kind).map(facilityLabel)
  return lines.length > 1 ? [`${lines.length} ${plural[kind]}`, ...lines] : lines
}

export const flagLabels = {
  p: 'Parking mapped at the trailhead',
  t: 'Toilet mapped at the trailhead',
  w: 'Drinking water mapped at the trailhead',
} as const

export async function trailContext(m: Pick<Meta, 'trailContext'>, id: string): Promise<TrailContext | undefined> {
  if (!m.trailContext) return undefined
  const [areas, bucket] = await Promise.all([
    json<AreaContext[]>(m.trailContext + '/areas.json'),
    json<ContextBucket>(m.trailContext + '/' + contextBucket(id) + '.json'),
  ])
  const [area, flags] = bucket[id] ?? [-1, '']
  return { area: areas[area], flags }
}

export async function trailFacilities(
  m: Pick<Meta, 'trailContext' | 'trailGuides' | 'release'>,
  id: string,
): Promise<Facility[]> {
  if (!m.trailContext) return []
  const bundled = await bundledFacilities(m, id).catch(() => undefined)
  if (bundled) return bundled
  const detail = await json<Record<string, Facility[]>>(m.trailContext + '/detail-' + contextBucket(id) + '.json')
  return detail[id] ?? []
}
