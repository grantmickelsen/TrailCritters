import type { Point, ReportArea, ReportSection, Species, Trail } from './model'

const colors = ['#62ddca', '#ffb567', '#cfb6fa', '#e7dc68']

export function reportColor(index: number) {
  return colors[index % colors.length]
}

export function reportAnchor({ lines }: ReportSection): Point {
  const paths = lines.map((line) => {
    const distances = line.map(([x, y], i) => i ? Math.hypot(x - line[i - 1][0], y - line[i - 1][1]) : 0)
    return { line, distances, length: distances.reduce((total, distance) => total + distance, 0) }
  })
  const { line, distances, length } = paths.reduce((longest, path) => path.length > longest.length ? path : longest)
  let remaining = length / 2
  for (let i = 1; i < line.length; i++) {
    if (remaining <= distances[i] && distances[i] > 0) {
      const [x, y] = line[i - 1]
      const fraction = remaining / distances[i]
      return [x + (line[i][0] - x) * fraction, y + (line[i][1] - y) * fraction]
    }
    remaining -= distances[i]
  }
  return line[0]
}

export const visitLabel = (count: number) =>
  count.toLocaleString() + (count === 1 ? ' reporting visit' : ' reporting visits')

export type SectionTotals = { visits: number; sections: number; exceeded: boolean }

/**
 * The whole-trail figure shown beside section counts: the same reporting
 * visits as the trail's species list, so the two views quote one number.
 */
export function sectionTotals(
  trail: Pick<Trail, 'rows'> | undefined,
  species: Pick<Species, 'id'> | undefined,
  sections: Pick<ReportSection, 'visits'>[],
): SectionTotals {
  const visits = trail?.rows.find((row) => row.species_id === species?.id)?.k ?? 0
  return { visits, sections: sections.length, exceeded: sections.some((section) => section.visits > visits) }
}

/** Says what each count includes, and why sections need not add up to the whole trail. */
export function sectionCountNote({ sections, exceeded }: SectionTotals) {
  return [
    'The whole-trail count includes iNaturalist reports closest to this trail.',
    'Section counts include iNaturalist reports within 100 m of each stretch.',
    exceeded ? 'Stretches another trail shares also count reports closest to that trail, so a section can exceed the whole trail.' : '',
    sections > 1 ? 'One visit can report from more than one stretch, so sections need not add up to the whole trail.' : '',
    'Counts reflect reporting effort.',
  ].filter(Boolean).join(' ')
}

/**
 * Species with qualifying reports on any of the given stretches, such as the
 * segments of one hike route. Section visit counts are not added up into a
 * route total: one visit can report from several stretches, and a stretch
 * shared with another trail also counts that trail's reports, so a sum can
 * exceed the whole trail. Lists keep the whole-trail count and use this only
 * to say which species were reported along the route.
 */
export function reportedOnStretches(sections: Pick<ReportArea, 'reports'>[]) {
  return new Set(sections.flatMap((section) => Object.keys(section.reports)))
}

const mileMeters = 1609.344
/** Pipeline sections without a name of their own are numbered pieces, "Section 11". */
export const numberedSection = /^Section \d+$/

const joinMeters = 15

/** Meters per degree of longitude and latitude near a latitude. */
const metersPerDegree = (lat: number) => [111320 * Math.cos(lat * (Math.PI / 180)), 110540]

/**
 * The trail's lines joined end to end into one path, flipping lines as
 * needed, or undefined when they branch or leave gaps. Miles along a trail
 * only mean something on one continuous path: on a network, counting along
 * lines in storage order gives different branches the same miles.
 */
export function singlePath(trail: Point[][]): Point[] | undefined {
  const lines = trail.filter((line) => line.length > 1)
  if (!lines.length) return undefined
  const [mx, my] = metersPerDegree(lines[0][0][1])
  const near = (a: Point, b: Point) => Math.hypot((a[0] - b[0]) * mx, (a[1] - b[1]) * my) <= joinMeters
  const ends = lines.flatMap((line) => [line[0], line[line.length - 1]])
  const linked = (point: Point) => ends.filter((other) => near(point, other)).length - 1
  // Start at a free end: a line end that no other line meets. A closed loop has none, so any end works.
  const first = lines.findIndex((line) => linked(line[0]) === 0 || linked(line[line.length - 1]) === 0)
  const used = new Set([Math.max(0, first)])
  let path = lines[Math.max(0, first)]
  if (first >= 0 && linked(path[0]) !== 0) path = [...path].reverse()
  path = [...path]
  while (used.size < lines.length) {
    const tail = path[path.length - 1]
    const matches = lines.flatMap((line, i) => used.has(i) ? [] :
      near(tail, line[0]) ? [{ i, line }] : near(tail, line[line.length - 1]) ? [{ i, line: [...line].reverse() }] : [])
    if (matches.length !== 1) return undefined
    used.add(matches[0].i)
    path.push(...matches[0].line.slice(1))
  }
  return path
}

/**
 * Where a stretch lies along its trail, in miles from the start of the
 * trail's path, measured by projecting the stretch's ends onto the path.
 * Undefined when the trail is not one continuous path.
 */
export function stretchMiles(trail: Point[][], stretch: Point[][]): [number, number] | undefined {
  const ends = stretch.flatMap((line) => (line.length ? [line[0], line[line.length - 1]] : []))
  const path = singlePath(trail)
  if (!ends.length || !path) return undefined
  const scale = metersPerDegree(ends[0][1])
  const along = ends.map(([px, py]) => {
    let best = Infinity, at = 0, walked = 0
    for (let i = 1; i < path.length; i++) {
      const ax = path[i - 1][0] * scale[0], ay = path[i - 1][1] * scale[1]
      const dx = path[i][0] * scale[0] - ax, dy = path[i][1] * scale[1] - ay
      const length = Math.hypot(dx, dy)
      const t = length ? Math.max(0, Math.min(1, ((px * scale[0] - ax) * dx + (py * scale[1] - ay) * dy) / length ** 2)) : 0
      const gap = Math.hypot(ax + t * dx - px * scale[0], ay + t * dy - py * scale[1])
      if (gap < best) [best, at] = [gap, walked + t * length]
      walked += length
    }
    return at / mileMeters
  })
  return [Math.min(...along), Math.max(...along)]
}

/** A stretch's own length in miles. */
export function stretchLength(stretch: Point[][]) {
  const lines = stretch.filter((line) => line.length > 1)
  if (!lines.length) return 0
  const [mx, my] = metersPerDegree(lines[0][0][1])
  return lines.reduce((total, line) => total + line.slice(1).reduce((sum, [x, y], i) =>
    sum + Math.hypot((x - line[i][0]) * mx, (y - line[i][1]) * my), 0), 0) / mileMeters
}

/**
 * A numbered section's label: its miles along the trail when the trail is one
 * continuous path, otherwise its own length, since the map's numbered badges
 * already say which stretch it is. Named sections keep their names.
 */
export function stretchLabel(label: string, trail: Point[][] | undefined, stretch: Point[][]) {
  if (!numberedSection.test(label)) return label
  const miles = trail ? stretchMiles(trail, stretch) : undefined
  if (!miles) {
    const length = stretchLength(stretch)
    return length ? `${length < 0.1 ? '<0.1' : length.toFixed(1)}-mile stretch` : label
  }
  const [from, to] = miles.map((mile) => mile.toFixed(1))
  return from === to ? `Mile ${from}` : `Miles ${from}–${to}`
}
