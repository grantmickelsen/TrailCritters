import type { Grid } from '../terrain-data'
import type { Point } from '../model'
import { singlePath } from '../report-sections'

// The walk itself: one continuous path in hiking order, where a GPS fix lies
// on it, and how high and how long the rest of it is.

const rad = Math.PI / 180
/** Meters per degree of longitude and latitude near a latitude. */
export const metersPerDegree = (lat: number): Point => [111320 * Math.cos(lat * rad), 110540]
export function meters(a: Point, b: Point) {
  const [mx, my] = metersPerDegree((a[1] + b[1]) / 2)
  return Math.hypot((b[0] - a[0]) * mx, (b[1] - a[1]) * my)
}
/** Compass bearing from a to b, 0 to 360 degrees clockwise from north. */
export function bearing(a: Point, b: Point) {
  const [mx, my] = metersPerDegree((a[1] + b[1]) / 2)
  return (Math.atan2((b[0] - a[0]) * mx, (b[1] - a[1]) * my) / rad + 360) % 360
}
/** The signed turn from one bearing to another, -180 to 180, right positive. */
export const turnBetween = (from: number, to: number) => ((to - from + 540) % 360) - 180
export const compassPoint = (degrees: number) =>
  ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(degrees / 45) % 8]
export const pathLength = (path: Point[]) =>
  path.reduce((sum, point, i) => (i ? sum + meters(path[i - 1], point) : 0), 0)

/** The nearest point on segment a-b to p, as a fraction along it and a distance in meters. */
function onSegment(p: Point, a: Point, b: Point, [mx, my]: Point) {
  const ax = (a[0] - p[0]) * mx, ay = (a[1] - p[1]) * my
  const dx = (b[0] - a[0]) * mx, dy = (b[1] - a[1]) * my
  const l2 = dx * dx + dy * dy
  const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0
  return { t, d: Math.hypot(ax + t * dx, ay + t * dy) }
}
const between = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]

export function nearestOnLines(p: Point, lines: Point[][]) {
  const scale = metersPerDegree(p[1])
  let best: { offset: number; point: Point } | undefined
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const { t, d } = onSegment(p, line[i - 1], line[i], scale)
      if (!best || d < best.offset) best = { offset: d, point: between(line[i - 1], line[i], t) }
    }
  }
  return best
}

// Line ends this close together are one junction, as in singlePath.
const joinMeters = 15
/** A path whose ends are this close is a loop. */
const loopMeters = 50

/**
 * A line walks one way. A loop returns to its start, and can be entered
 * anywhere. A lollipop is a stem to a loop and back: it returns to its start
 * but has to begin there.
 */
export type PathKind = 'line' | 'loop' | 'lollipop'
export type HikePath = {
  points: Point[]
  kind: PathKind
  /** False when the trail branches and this is only its longest way through. */
  whole: boolean
}

export function kindOf(points: Point[]): PathKind {
  return points.length > 3 && meters(points[0], points[points.length - 1]) <= loopMeters && pathLength(points) > 200
    ? 'loop' : 'line'
}

/**
 * A path that ends partway along itself is a stem and a loop. The hiker still
 * has to walk the stem back, so add it.
 */
function closeStem(points: Point[]): Pick<HikePath, 'points' | 'kind'> {
  const kind = kindOf(points)
  if (kind !== 'line') return { points, kind }
  for (const path of [points, [...points].reverse()]) {
    const end = path[path.length - 1]
    let left = pathLength(path), stem = 0
    for (let i = 1; i < path.length - 1; i++) {
      const step = meters(path[i - 1], path[i])
      stem += step
      left -= step
      if (left <= 200) break
      if (stem > loopMeters && meters(path[i], end) <= joinMeters)
        return { points: [...path, ...path.slice(0, i + 1).reverse()], kind: 'lollipop' }
    }
  }
  return { points, kind }
}

type Edge = { from: number; to: number; line: Point[]; length: number }

/**
 * One continuous walk along a trail. Catalog trails are often several lines
 * with spurs and parallel pieces; for those, this is the longest shortest
 * way between two of the trail's ends.
 */
export function hikePath(lines: Point[][]): HikePath | undefined {
  const usable = lines.filter((line) => line.length > 1)
  const single = singlePath(usable)
  if (single) return { ...closeStem(single), whole: true }
  if (!usable.length) return undefined

  const nodes: Point[] = []
  const node = (point: Point) => {
    const found = nodes.findIndex((other) => meters(point, other) <= joinMeters)
    return found >= 0 ? found : nodes.push(point) - 1
  }
  const ends = usable.flatMap((line) => [line[0], line[line.length - 1]])
  const edges: Edge[] = []
  for (const line of usable) {
    // Split where another line ends partway along this one.
    const cuts = ends.flatMap((end) => {
      const scale = metersPerDegree(end[1])
      let best = { d: Infinity, at: 0 }
      for (let i = 1; i < line.length; i++) {
        const { t, d } = onSegment(end, line[i - 1], line[i], scale)
        if (d < best.d) best = { d, at: i - 1 + t }
      }
      const cut = between(line[Math.floor(best.at)], line[Math.min(line.length - 1, Math.floor(best.at) + 1)], best.at % 1)
      return best.d <= joinMeters && meters(cut, line[0]) > joinMeters && meters(cut, line[line.length - 1]) > joinMeters
        ? [{ at: best.at, point: cut }] : []
    }).sort((a, b) => a.at - b.at)
    let piece: Point[] = [line[0]], next = 1
    const close = () => {
      const length = pathLength(piece)
      if (length > 0) edges.push({ from: node(piece[0]), to: node(piece[piece.length - 1]), line: piece, length })
    }
    let last: Point | undefined
    for (const cut of cuts) {
      if (last && meters(last, cut.point) <= joinMeters) continue
      while (next <= Math.floor(cut.at)) piece.push(line[next++])
      piece.push(cut.point)
      close()
      piece = [cut.point]
      last = cut.point
    }
    while (next < line.length) piece.push(line[next++])
    close()
  }

  function reach(start: number) {
    const cost = new Map([[start, 0]]), via = new Map<number, { edge: Edge; from: number }>()
    const open = new Set([start])
    while (open.size) {
      let current = -1
      for (const id of open) if (current < 0 || cost.get(id)! < cost.get(current)!) current = id
      open.delete(current)
      for (const edge of edges) {
        if (edge.from === edge.to || (edge.from !== current && edge.to !== current)) continue
        const other = edge.from === current ? edge.to : edge.from
        const total = cost.get(current)! + edge.length
        if (total >= (cost.get(other) ?? Infinity)) continue
        cost.set(other, total)
        via.set(other, { edge, from: current })
        open.add(other)
      }
    }
    let far = start
    for (const [id, total] of cost) if (total > cost.get(far)!) far = id
    return { far, via, length: cost.get(far)! }
  }
  // Farthest from anywhere, then farthest from there, in the piece with the longest way through.
  let best: { start: number; end: number; via: ReturnType<typeof reach>['via']; length: number } | undefined
  const seen = new Set<number>()
  for (let i = 0; i < nodes.length; i++) {
    if (seen.has(i)) continue
    const first = reach(i)
    seen.add(i)
    for (const id of first.via.keys()) seen.add(id)
    const second = reach(first.far)
    if (!best || second.length > best.length) best = { start: first.far, end: second.far, via: second.via, length: second.length }
  }
  if (!best) return undefined
  let points: Point[] = []
  for (let at = best.end; at !== best.start;) {
    const { edge, from } = best.via.get(at)!
    points = [...(edge.to === at ? edge.line : [...edge.line].reverse()), ...points.slice(points.length ? 1 : 0)]
    at = from
  }
  // A closed line at either end of the way through makes a lollipop: out along the stem, around, and back.
  const loops = edges.filter((edge) => edge.from === edge.to && edge.length > 200)
  const loopAt = (id: number) => loops.filter((edge) => edge.from === id).sort((a, b) => b.length - a.length)[0]
  const atEnd = loopAt(best.end), atStart = loopAt(best.start)
  const loop = atEnd ?? atStart
  // A loop standing apart from the way found, when it is the longer walk.
  const apart = [...loops].sort((a, b) => b.length - a.length)[0]
  if (apart && apart.length > best.length + (loop?.length ?? 0) || !points.length) {
    const line = apart?.line ?? [...usable].sort((a, b) => pathLength(b) - pathLength(a))[0]
    return { points: line, kind: kindOf(line), whole: false }
  }
  if (loop) {
    const stem = atEnd ? points : [...points].reverse()
    return { points: [...stem, ...loop.line.slice(1), ...[...stem].reverse().slice(1)], kind: 'lollipop', whole: edges.length === 2 }
  }
  return { points, kind: kindOf(points), whole: false }
}

/** Start a loop at the point nearest the hiker, since any trailhead on it works. */
export function rotateLoop(points: Point[], near: Point): Point[] {
  let best = 0
  points.forEach((point, i) => { if (meters(point, near) < meters(points[best], near)) best = i })
  if (!best || best === points.length - 1) return points
  return [...points.slice(best), ...points.slice(1, best + 1)]
}

export type Trip = 'one-way' | 'out-back'
export type Route = {
  points: Point[]
  /** Meters from the start at each point. */
  at: number[]
  length: number
  kind: PathKind
  /** The second half retraces the first. */
  outBack: boolean
}

export function makeRoute(path: Pick<HikePath, 'points' | 'kind'>, trip: Trip, reverse: boolean): Route {
  const forward = reverse ? [...path.points].reverse() : path.points
  const outBack = trip === 'out-back' && path.kind === 'line'
  const points = outBack ? [...forward, ...[...forward].reverse().slice(1)] : forward
  const at = [0]
  for (let i = 1; i < points.length; i++) at.push(at[i - 1] + meters(points[i - 1], points[i]))
  return { points, at, length: at[at.length - 1], kind: path.kind, outBack }
}

function indexAt(at: number[], s: number) {
  let low = 0, high = at.length - 1
  while (high - low > 1) {
    const middle = (low + high) >> 1
    if (at[middle] <= s) low = middle
    else high = middle
  }
  return low
}
export function pointAt(route: Route, s: number): Point {
  const i = indexAt(route.at, s), length = route.at[i + 1] - route.at[i]
  return between(route.points[i], route.points[i + 1], length ? Math.max(0, Math.min(1, (s - route.at[i]) / length)) : 0)
}
/** The route's points from one distance to another, in that order. */
export function stretch(route: Route, from: number, to: number): Point[] {
  const [low, high] = from <= to ? [from, to] : [to, from]
  const inner = route.points.filter((_, i) => route.at[i] > low && route.at[i] < high)
  const points = [pointAt(route, low), ...inner, pointAt(route, high)]
  return from <= to ? points : points.reverse()
}

export type Match = { s: number; offset: number; point: Point }

/**
 * Where on the route a fix is. The nearest line wins, but routes pass the same
 * place twice (out and back, switchbacks, shared stems), so ties go to the
 * passage that continues from the last match in the direction of travel.
 */
export function matchRoute(route: Route, p: Point, previous?: number, heading?: number): Match {
  const scale = metersPerDegree(p[1])
  let best: Match | undefined, bestCost = Infinity
  for (let i = 1; i < route.points.length; i++) {
    const a = route.points[i - 1], b = route.points[i]
    const { t, d } = onSegment(p, a, b, scale)
    if (d >= bestCost) continue
    const s = route.at[i - 1] + (route.at[i] - route.at[i - 1]) * t
    let cost = d
    if (heading !== undefined) cost += 10 * (1 - Math.cos(turnBetween(bearing(a, b), heading) * rad))
    if (previous === undefined) cost += s * 1e-5
    else {
      // Turning around early on an out-and-back continues on the mirrored half.
      const mirrored = route.outBack ? 8 + 0.05 * Math.abs(route.length - s - previous) : Infinity
      cost += Math.min(25, 0.05 * Math.abs(s - previous), mirrored)
    }
    if (cost < bestCost) {
      bestCost = cost
      best = { s, offset: d, point: between(a, b, t) }
    }
  }
  return best!
}

/** Ground elevation in meters from the trail's terrain grid, or undefined outside it. */
export function gridElevation(grid: Grid | undefined, [lng, lat]: Point): number | undefined {
  if (!grid) return undefined
  const [west, south, east, north] = grid.bounds, top = grid.size - 1
  const x = ((lng - west) / (east - west)) * top, y = ((north - lat) / (north - south)) * top
  if (!(x >= 0 && y >= 0 && x <= top && y <= top)) return undefined
  const i = Math.min(top - 1, Math.floor(x)), j = Math.min(top - 1, Math.floor(y))
  const a = x - i, b = y - j, k = j * grid.size + i
  return ((1 - b) * ((1 - a) * grid.z[k] + a * grid.z[k + 1]) +
    b * ((1 - a) * grid.z[k + grid.size] + a * grid.z[k + grid.size + 1])) / 10
}

/**
 * Rises smaller than this are noise, not climbing. One meter on the terrain
 * grid comes closest to the catalog's ascents; satellite altitude wanders more.
 */
export const climbStep = { terrain: 1, gps: 8 }
export type Climb = { ref?: number; gain: number; loss: number }
export function climb(state: Climb, z: number, step = climbStep.terrain) {
  if (state.ref === undefined) state.ref = z
  else if (z - state.ref >= step) {
    state.gain += z - state.ref
    state.ref = z
  } else if (state.ref - z >= step) {
    state.loss += state.ref - z
    state.ref = z
  }
}

/** Tobler's hiking function: walking time in seconds over a distance and rise. */
export function walkSeconds(distance: number, rise: number) {
  if (distance <= 0) return 0
  const slope = Math.max(-1, Math.min(1, rise / distance))
  return distance / ((6000 / 3600) * Math.exp(-3.5 * Math.abs(slope + 0.05)))
}

export type Profile = {
  /** Even samples along the route: meters from the start, elevation, and walking seconds so far. */
  s: number[]
  z: (number | undefined)[]
  seconds: number[]
  gain: number | undefined
}
export function makeProfile(route: Route, grid: Grid | undefined): Profile {
  const count = Math.max(2, Math.min(600, Math.ceil(route.length / 25) + 1))
  const s = Array.from({ length: count }, (_, i) => (route.length * i) / (count - 1))
  const z = s.map((at) => gridElevation(grid, pointAt(route, at)))
  const seconds = [0], up: Climb = { gain: 0, loss: 0 }
  z.forEach((height, i) => {
    if (height !== undefined) climb(up, height)
    if (i) {
      const before = z[i - 1]
      seconds.push(seconds[i - 1] + walkSeconds(s[i] - s[i - 1],
        height === undefined || before === undefined ? 0 : height - before))
    }
  })
  return { s, z, seconds, gain: z.every((height) => height !== undefined) ? up.gain : undefined }
}
export function secondsAt(profile: Profile, s: number) {
  const i = indexAt(profile.s, s), span = profile.s[i + 1] - profile.s[i]
  const t = span ? Math.max(0, Math.min(1, (s - profile.s[i]) / span)) : 0
  return profile.seconds[i] + (profile.seconds[i + 1] - profile.seconds[i]) * t
}

/** Contour lines from the terrain grid, so the map shows the ground's shape with no connection. */
export function contours(grid: Grid, stepFeet: number) {
  const step = stepFeet * 0.3048 * 10, { size, z } = grid, [west, south, east, north] = grid.bounds
  const place = (x: number, y: number): Point =>
    [west + ((east - west) * x) / (size - 1), north - ((north - south) * y) / (size - 1)]
  const levels = new Map<number, Point[][]>()
  for (let j = 0; j < size - 1; j++) for (let i = 0; i < size - 1; i++) {
    const corners = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]].map(([x, y]) => ({ x, y, z: z[y * size + x] }))
    // Two triangles per cell leave no ambiguous saddles.
    for (const triangle of [[corners[0], corners[1], corners[2]], [corners[0], corners[2], corners[3]]]) {
      const heights = triangle.map((corner) => corner.z)
      for (let n = Math.floor(Math.min(...heights) / step) + 1; n * step <= Math.max(...heights); n++) {
        const level = n * step, crossing: Point[] = []
        triangle.forEach((a, k) => {
          const b = triangle[(k + 1) % 3]
          if ((a.z < level) === (b.z < level)) return
          const t = (level - a.z) / (b.z - a.z)
          crossing.push(place(a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t))
        })
        if (crossing.length !== 2) continue
        const lines = levels.get(n)
        if (lines) lines.push(crossing)
        else levels.set(n, [crossing])
      }
    }
  }
  return [...levels].map(([n, lines]) => ({ feet: n * stepFeet, major: n % 5 === 0, lines }))
}
