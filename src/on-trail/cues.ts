import { VectorTile } from '@mapbox/vector-tile'
import Pbf from 'pbf'
import type { Facility } from '../context'
import { facilityLabel } from '../context'
import type { Point } from '../model'
import { bearing, meters, metersPerDegree, pointAt, turnBetween, type Route } from './route'

// Directions for the walk. Forks come from the paths and roads in the
// OpenStreetMap basemap tiles; nothing is announced where the trail and the
// basemap disagree about where the path runs.

export type Way = { line: Point[]; kind: string; bridge: boolean }
export type Name = { line: Point[]; name: string }
export type Network = { ways: Way[]; names: Name[] }
/** A path leaving the trail: where, which way, and what it is. */
export type Fork = { point: Point; toward: number; name?: string; kind: string }
export type Cue = {
  /** Meters along the route. */
  s: number
  kind: 'left' | 'right' | 'straight' | 'place' | 'turnaround' | 'end'
  text: string
}

const walkable = new Set(['path', 'track', 'service', 'minor', 'tertiary', 'secondary', 'primary', 'trunk'])

/** Paths, roads and their names from one zoom 14 basemap tile. */
export function readNetwork(data: ArrayBuffer, x: number, y: number, z: number): Network {
  const result: Network = { ways: [], names: [] }
  if (!data.byteLength) return result
  const tile = new VectorTile(new Pbf(data)), across = 2 ** z
  for (const layerName of ['transportation', 'transportation_name']) {
    const layer = tile.layers[layerName]
    for (let i = 0; i < (layer?.length ?? 0); i++) {
      const feature = layer.feature(i), { class: kind, name, brunnel } = feature.properties
      if (feature.type !== 2 || !walkable.has(String(kind))) continue
      for (const part of feature.loadGeometry()) {
        const line = part.map((p): Point => [
          ((x + p.x / layer.extent) / across) * 360 - 180,
          (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + p.y / layer.extent)) / across))) * 180) / Math.PI,
        ])
        if (line.length < 2) continue
        if (layerName === 'transportation') result.ways.push({ line, kind: String(kind), bridge: !!brunnel })
        else if (typeof name === 'string') result.names.push({ line, name })
      }
    }
  }
  return result
}

const cell = 40
const onPath = 10
const offPath = 25
/** Looks up how far points are from a set of lines, up to one cell away. */
function finder(lines: Point[][], origin: Point) {
  const [mx, my] = metersPerDegree(origin[1])
  const flat = ([x, y]: Point): Point => [(x - origin[0]) * mx, (y - origin[1]) * my]
  const cells = new Map<string, [Point, Point, number][]>()
  lines.forEach((line, index) => {
    const points = line.map(flat)
    for (let i = 1; i < points.length; i++) {
      const [a, b] = [points[i - 1], points[i]]
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / cell))
      const keys = new Set<string>()
      for (let k = 0; k <= steps; k++)
        keys.add(Math.floor((a[0] + ((b[0] - a[0]) * k) / steps) / cell) + ',' + Math.floor((a[1] + ((b[1] - a[1]) * k) / steps) / cell))
      for (const key of keys) {
        const list = cells.get(key)
        if (list) list.push([a, b, index])
        else cells.set(key, [[a, b, index]])
      }
    }
  })
  return (point: Point) => {
    const [px, py] = flat(point), cx = Math.floor(px / cell), cy = Math.floor(py / cell)
    let d = Infinity, index = -1
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cy - 1; j <= cy + 1; j++) {
      for (const [a, b, line] of cells.get(i + ',' + j) ?? []) {
        const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy
        const t = l2 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / l2)) : 0
        const gap = Math.hypot(a[0] + t * dx - px, a[1] + t * dy - py)
        if (gap < d) [d, index] = [gap, line]
      }
    }
    return { d, index }
  }
}
function densify(line: Point[], step: number) {
  const points = [line[0]]
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]], n = Math.max(1, Math.ceil(meters(a, b) / step))
    for (let k = 1; k <= n; k++) points.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
  }
  return points
}

/**
 * Forks along a path, or undefined when the basemap doesn't trace it closely
 * enough to say. Some catalog trails sit tens of meters off the mapped path,
 * and there every bend would read as a fork.
 */
export function findForks(path: Point[], network: Network, trailName: string): Fork[] | undefined {
  if (path.length < 2 || !network.ways.length) return undefined
  const toWays = finder(network.ways.map((way) => way.line), path[0])
  const samples = densify(path, 25)
  if (samples.filter((point) => toWays(point).d <= onPath).length < samples.length * 0.8) return undefined
  const toPath = finder([path], path[0])
  const toNames = finder(network.names.map((item) => item.line), path[0])
  const forks: Fork[] = []
  for (const way of network.ways) {
    // A road bridge over the trail, or a trail bridge over a road, is no junction.
    if (way.bridge && way.kind !== 'path') continue
    const points = densify(way.line, 6), gaps = points.map((point) => toPath(point).d)
    for (const [line, distance] of [[points, gaps], [[...points].reverse(), [...gaps].reverse()]] as const) {
      let last = -1
      for (let i = 0; i < line.length; i++) {
        if (distance[i] <= onPath) last = i
        else if (last >= 0 && distance[i] > offPath) {
          // The same path drawn slightly differently comes straight back.
          let returns = false
          for (let k = i, walked = 0; k < line.length && walked < 120 && !returns; k++) {
            walked += k > i ? meters(line[k - 1], line[k]) : 0
            returns = distance[k] <= onPath
          }
          if (!returns) {
            const name = toNames(line[Math.min(line.length - 1, i + 2)])
            const label = name.d <= 6 ? network.names[name.index].name : undefined
            forks.push({ point: line[last], toward: bearing(line[last], line[i]), kind: way.kind,
              name: label === trailName ? undefined : label })
          }
          last = -1
        }
      }
    }
  }
  // Neighboring tiles repeat the ways that cross their shared edge.
  return forks.filter((fork, i) => !forks.slice(0, i).some((other) =>
    meters(fork.point, other.point) < 25 && Math.abs(turnBetween(fork.toward, other.toward)) < 35 &&
    (other.name || !fork.name || ((other.name = fork.name), true))))
}

/** Every distance at which the route passes a point. */
export function passes(route: Route, point: Point, within: number) {
  const scale = metersPerDegree(point[1]), found: { s: number; d: number }[] = []
  for (let i = 1; i < route.points.length; i++) {
    const [a, b] = [route.points[i - 1], route.points[i]]
    const ax = (a[0] - point[0]) * scale[0], ay = (a[1] - point[1]) * scale[1]
    const dx = (b[0] - a[0]) * scale[0], dy = (b[1] - a[1]) * scale[1], l2 = dx * dx + dy * dy
    const t = l2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / l2)) : 0
    const d = Math.hypot(ax + t * dx, ay + t * dy)
    if (d > within) continue
    const s = route.at[i - 1] + (route.at[i] - route.at[i - 1]) * t
    const last = found[found.length - 1]
    if (last && s - last.s < 2 * within + 20) {
      if (d < last.d) found[found.length - 1] = { s, d }
    } else found.push({ s, d })
  }
  return found
}

const noun = (fork: Fork) => fork.name ?? (fork.kind === 'path' ? 'unnamed path' : fork.kind === 'track' ? 'dirt road' : 'road')
const reach = 25

export function makeCues(route: Route, forks: Fork[], facilities: Facility[]): Cue[] {
  const cues: Cue[] = []
  const met: { s: number; forks: Fork[] }[] = []
  for (const { s, fork } of forks.flatMap((fork) => passes(route, fork.point, 15).map(({ s }) => ({ s, fork })))
    .sort((a, b) => a.s - b.s)) {
    if (s < reach || s > route.length - reach || (route.outBack && Math.abs(s - route.length / 2) < reach)) continue
    const last = met[met.length - 1]
    if (last && s - last.s < 20) last.forks.push(fork)
    else met.push({ s, forks: [fork] })
  }
  for (const { s, forks: here } of met) {
    const at = pointAt(route, s)
    const into = bearing(pointAt(route, s - reach), at), out = bearing(at, pointAt(route, s + reach))
    const turn = turnBetween(into, out)
    const names = [...new Set(here.map(noun))]
    const place = names.length > 1 ? names[0] + ' and ' + names.slice(1).join(', ') : names[0]
    const at_ = here.some((fork) => fork.name) ? 'at ' + place : 'at the ' + place
    if (Math.abs(turn) >= 30) {
      const side = turn > 0 ? 'right' : 'left', size = Math.abs(turn)
      cues.push({ s, kind: side, text: (size > 120 ? 'Sharp ' + side : size < 55 ? 'Bear ' + side : 'Turn ' + side) + ' ' + at_ })
      continue
    }
    // A path splitting off close beside the way ahead is the one people take by mistake.
    const beside = here.map((fork) => turnBetween(out, fork.toward)).filter((angle) => Math.abs(angle) < 50)
      .sort((a, b) => Math.abs(a) - Math.abs(b))[0]
    if (beside !== undefined) {
      const side = beside > 0 ? 'left' : 'right'
      cues.push({ s, kind: side, text: 'Keep ' + side + ' ' + at_ })
    } else cues.push({ s, kind: 'straight', text: 'Continue straight past ' + (here.some((fork) => fork.name) ? '' : 'the ') + place })
  }
  for (const facility of facilities) {
    if (facility.k === 'parking') continue
    for (const { s } of passes(route, facility.c, 60)) cues.push({ s, kind: 'place', text: facilityLabel(facility) })
  }
  if (route.outBack) cues.push({ s: route.length / 2, kind: 'turnaround', text: 'Turn around at the end of the trail' })
  cues.push({ s: route.length, kind: 'end', text: route.outBack || route.kind !== 'line' ? 'Back at the start' : 'End of the trail' })
  return cues.sort((a, b) => a.s - b.s)
}
