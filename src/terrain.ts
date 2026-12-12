import type { Box, Point, Trail } from './model'
import { habitat, type Conditions } from './ecology'
import SunCalc from 'suncalc'

export type Grid = {
  bounds: Box
  size: number
  z: number[] // decimetres, west to east, starting at the north edge
  cover: number[]
  flora?: string // LANDFIRE type, cover, height planes
  shore?: { size: number; bits: string } // packed WorldCover water mask, north-west first
  channels?: { river: boolean; points: Point[] }[] // downstream, 0..4096 from NW
  partial?: boolean
}

export function packPath(trail: Trail) {
  let shard = 0
  if (!trail.version.startsWith('sample-'))
    for (const byte of new TextEncoder().encode(trail.id)) shard = (shard * 31 + byte) % 4096
  return `/terrain/${trail.version}/${shard}.bin`
}

export async function readTerrain(trail: Trail, signal: AbortSignal) {
  const response = await fetch(packPath(trail), { signal })
  if (!response.ok || !response.body) throw Error('Missing terrain')
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  const grid: Grid = (await new Response(stream).json())[trail.id]
  if (
    !grid ||
    !Number.isInteger(grid.size) ||
    grid.size < 2 ||
    grid.size > 97 ||
    !grid.bounds.every(Number.isFinite) ||
    !(grid.bounds[2] > grid.bounds[0] && grid.bounds[3] > grid.bounds[1]) ||
    grid.z.length !== grid.size ** 2 ||
    grid.cover.length !== grid.z.length ||
    !grid.z.every(Number.isFinite) ||
    (grid.channels !== undefined &&
      (!Array.isArray(grid.channels) ||
        !grid.channels.every(
          ({ river, points }) =>
            typeof river === 'boolean' &&
            Array.isArray(points) &&
            points.length >= 2 &&
            points.every(
              (p) =>
                Array.isArray(p) &&
                p.length === 2 &&
                p.every((n) => Number.isInteger(n) && n >= 0 && n <= 4096),
            ),
        )))
  )
    throw Error('Invalid grid')
  return grid
}

// Keep the route visible as a flat cutout for older guides without terrain packs.
export function flatGrid([w, s, e, n]: Box): Grid {
  const cos = Math.cos(((s + n) * Math.PI) / 360)
  const span = Math.max((e - w) * cos, n - s, 0.00001) * 0.67
  const x = (w + e) / 2,
    y = (s + n) / 2
  return {
    bounds: [x - span / cos, y - span, x + span / cos, y + span],
    size: 2,
    z: [0, 0, 0, 0],
    cover: [0, 0, 0, 0],
  }
}

export function contourStep(range: number) {
  const target = Math.max(1, range / 24)
  const magnitude = 10 ** Math.floor(Math.log10(target))
  return [1, 2, 5, 10].find((v) => v * magnitude >= target)! * magnitude
}

export function sunlight(now: number, [lng, lat]: Point) {
  const { altitude, azimuth } = SunCalc.getPosition(new Date(now), lat, lng)
  // SunCalc measures from south towards west. Grid u is east, v is south.
  const bearing = azimuth + Math.PI
  const up = Math.sin(altitude)
  return {
    altitude,
    bearing,
    up,
    east: -Math.sin(azimuth) * Math.cos(altitude),
    south: Math.cos(azimuth) * Math.cos(altitude),
    daylight: Math.max(0, Math.min(1, (up + 0.12) / 0.35)),
    direct: Math.max(0, Math.min(1, up * 8)),
  }
}

export type Sun = ReturnType<typeof sunlight>

// Screen height contributed by one unit of horizontal depth.
export const tilt = 0.56

export function shoreline(shore: Grid['shore']) {
  if (!shore || !Number.isInteger(shore.size) || shore.size < 2 || shore.size > 1025) return
  const { size, bits } = shore
  const bytes = atob(bits)
  if (bytes.length !== Math.ceil((size * size) / 8)) return
  const mask = new Uint8Array(size * size)
  for (let i = 0; i < mask.length; i++) mask[i] = (bytes.charCodeAt(i >> 3) >> (7 - (i & 7))) & 1
  // Sample in geographic coordinates, independently of terrain exaggeration
  // and camera angle. Interpolate to soften the edges of individual cells.
  return (u: number, v: number) => {
    const x = Math.max(0, Math.min(1, u)) * (size - 1)
    const y = Math.max(0, Math.min(1, v)) * (size - 1)
    const i = Math.min(size - 2, Math.floor(x))
    const j = Math.min(size - 2, Math.floor(y))
    const a = x - i,
      b = y - j,
      k = j * size + i
    return (
      (1 - b) * ((1 - a) * mask[k] + a * mask[k + 1]) +
      b * ((1 - a) * mask[k + size] + a * mask[k + size + 1])
    )
  }
}

export function terrain(
  grid: Grid,
  lines: Point[][],
  dark: boolean,
  sun: Sun,
  conditions: Conditions = { now: Date.now() },
) {
  const environment = habitat(grid, conditions, dark)
  sun = { ...sun, direct: sun.direct * (1 - environment.cloud ** 2 * 0.85) }
  const {
    bounds: [west, south, east, north],
    size,
    cover,
  } = grid
  const top = size - 1
  const feet = grid.z.map((v) => v / 3.048)
  const low = Math.min(...feet),
    range = Math.max(...feet) - low
  const span = ((north - south) * 111320) / 0.3048
  const relief = Math.min(0.27, (range / span) * 1.45 + Math.min(0.085, (range / span) * 3))
  const step = contourStep(range)
  // Light the actual slopes. The exaggerated display heights would cast
  // much longer shadows, especially on otherwise level coastal trails.
  const ground = feet.map((v) => ((v - low) / span) * top)
  function visibleSun(x: number, y: number) {
    if (sun.up <= 0) return 0
    const z0 = ground[y * size + x]
    const stride = 1 / Math.max(Math.abs(sun.east), Math.abs(sun.south))
    for (let t = stride; z0 + t * sun.up < (range / span) * top; t += stride) {
      const u = x + t * sun.east,
        v = y + t * sun.south
      if (u < 0 || v < 0 || u > top || v > top) break
      const i = Math.floor(u),
        j = Math.floor(v)
      const a = u - i,
        b = v - j
      const ridge =
        (1 - b) * ((1 - a) * ground[at(i, j)] + a * ground[at(i + 1, j)]) +
        b * ((1 - a) * ground[at(i, j + 1)] + a * ground[at(i + 1, j + 1)])
      if (ridge > z0 + t * sun.up) return 0
    }
    return sun.direct
  }
  const z = feet.map((v) => (relief * (v - low)) / (range || 1))
  const at = (x: number, y: number) =>
    Math.max(0, Math.min(y, top)) * size + Math.max(0, Math.min(x, top))
  const height = (u: number, v: number) => {
    const x = Math.floor(u * top),
      y = Math.floor(v * top)
    const a = u * top - x,
      b = v * top - y
    // Use the same north-east to south-west diagonal as the rendered mesh.
    const ne = z[at(x + 1, y)],
      sw = z[at(x, y + 1)]
    return a + b <= 1
      ? (1 - a - b) * z[at(x, y)] + a * ne + b * sw
      : (a + b - 1) * z[at(x + 1, y + 1)] + (1 - b) * ne + (1 - a) * sw
  }
  // Interpolate along long segments so even sparse paths follow hills and valleys.
  const routes = lines
    .map((line) => {
      const result: number[][] = []
      let a = 0,
        b = 0
      for (const [lng, lat] of line) {
        const u = (lng - west) / (east - west),
          v = (north - lat) / (north - south)
        const count = result.length ? Math.max(1, Math.ceil(Math.hypot(u - a, v - b) * top * 2)) : 1
        for (let j = 1; j <= count; j++) {
          const x = a + ((u - a) * j) / count,
            y = b + ((v - b) * j) / count
          result.push([x, y, height(x, y)])
        }
        a = u
        b = v
      }
      return result
    })
    .filter((path) => path.length)

  // A low trail behind a high rim can otherwise be drawn across the exposed
  // rock face. Limit the display scale once for all camera bearings. When a
  // rim vertex lines up with a route point, their depth gap is their distance.
  let scale = 1
  for (let i = 0; i < z.length; i++) {
    const x = i % size,
      y = Math.floor(i / size)
    if (x && y && x !== top && y !== top) continue
    const u = x / top,
      v = y / top
    for (const route of routes) {
      for (const p of route) {
        const rise = z[i] - p[2]
        if (rise <= 0) continue
        const distance = Math.sqrt((u - p[0]) ** 2 + (v - p[1]) ** 2)
        const margin = Math.min(0.024, distance * 0.2)
        scale = Math.min(scale, (distance * tilt - margin) / rise)
      }
    }
  }
  if (scale < 1) {
    for (let i = 0; i < z.length; i++) z[i] *= scale
    for (const route of routes) for (const p of route) p[2] = height(p[0], p[1])
  }

  const base = environment.cells.map((cell) => cell.rgb)
  const rock = dark ? [130, 142, 148] : [205, 198, 188]
  const vertices = z.map((h, i) => {
    const x = i % size,
      y = Math.floor(i / size)
    const dx = ((z[at(x + 1, y)] - z[at(x - 1, y)]) * top) / 2
    const dy = ((z[at(x, y + 1)] - z[at(x, y - 1)]) * top) / 2
    const gx = (ground[at(x + 1, y)] - ground[at(x - 1, y)]) / (x === 0 || x === top ? 1 : 2)
    const gy = (ground[at(x, y + 1)] - ground[at(x, y - 1)]) / (y === 0 || y === top ? 1 : 2)
    const direct = visibleSun(x, y)
    const diffuse = Math.max(0, sun.up - gx * sun.east - gy * sun.south) / Math.hypot(1, gx, gy)
    const warm = Math.max(0, 1 - sun.up * 2.4)
    const water = cover[i] === 80 ? 1 : 0
    const tint =
      cover[i] === 80 ? 0 : Math.min(0.48, Math.hypot(dx, dy) * 0.28) * (1 - environment.cells[i].snow)
    const rgb = base[i].map((v, k) => {
      const mixed =
        (v * 3 +
          base[at(x - 1, y)][k] +
          base[at(x + 1, y)][k] +
          base[at(x, y - 1)][k] +
          base[at(x, y + 1)][k]) /
        7
      const ambient = 0.55 + k * 0.095 + sun.daylight * (0.21 - k * 0.095)
      const beam = direct * diffuse * (0.55 + warm * (0.36 - k * 0.31))
      return (mixed * (1 - tint) + rock[k] * tint) * (ambient + beam)
    })
    return {
      u: x / top,
      v: y / top,
      h,
      level: feet[i] / step,
      rgb,
      water,
      direct,
      material: environment.cells[i].material,
      snow: environment.cells[i].snow,
    }
  })
  const channels = grid.channels ?? []
  return {
    vertices,
    environment,
    routes,
    size,
    step,
    range,
    height,
    cover,
    dark,
    sun,
    channels,
    waterAt: shoreline(grid.shore),
  }
}

export type Surface = ReturnType<typeof terrain>
