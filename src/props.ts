import { facilityLabel, type Facility } from './context'
import type { Point } from './model'
import type { Surface } from './terrain'

// Trailhead facilities from Overture, drawn in the same cut-paper style as the
// plants. Lots and parked cars lie on the ground at their true size. Buildings
// and fixtures are small 3D models that share one scale: never smaller than
// life, and on wider cutouts about as tall as a young tree, so an outhouse
// still reads at the default zoom. A map badge above each one names it.

type XY = { x: number; y: number }
type UV = [u: number, v: number]
export type Standing = 'outhouse' | 'restroom' | 'portable' | 'kiosk' | 'spigot' | 'sign'
export type Lot = { ring: UV[]; center: UV; surface?: Facility['s']; label: string; cars: UV[][] }
export type Prop = { kind: Standing; u: number; v: number; label: string; glyph?: 'P' | 'WC' | 'water' }
export type Site = { lots: Lot[]; props: Prop[]; scale: number; meters: number }
/** A hover target in CSS pixels. Lots are hit by their outline, props by a radius. */
export type Spot = { x: number; y: number; r: number; label: string; outline?: XY[] }

export function spotAt(spots: Spot[], x: number, y: number) {
  let best: Spot | undefined,
    distance = Infinity
  for (const spot of spots) {
    if (spot.outline) continue
    const d = Math.hypot(spot.x - x, spot.y - y)
    if (d <= spot.r && d < distance) [best, distance] = [spot, d]
  }
  if (best) return best
  return spots.find((spot) => spot.outline && within(spot.outline.map((p): UV => [p.x, p.y]), x, y))
}

/** Square meters per parking space, the median for tagged trailhead lots. */
const STALL = 32
const INSIDE = 0.015

/** Cutout units for 60 sprite pixels (3 m): true scale, or the height of a 19 m tree if larger. */
export function propScale(meters: number) {
  return Math.max(3 / meters, 0.018 + 0.00085 * 19)
}

export function standing(f: Facility): Standing | undefined {
  if (f.k === 'toilet') return f.t ?? 'outhouse'
  if (f.k === 'kiosk') return 'kiosk'
  if (f.k === 'water') return 'spigot'
  return undefined
}

function inside([u, v]: UV) {
  return u > INSIDE && u < 1 - INSIDE && v > INSIDE && v < 1 - INSIDE
}

/** Where the line from the cutout centre towards a point leaves the cutout. */
export function rimPoint([u, v]: UV): UV {
  const du = u - 0.5,
    dv = v - 0.5
  const t = (0.5 - 0.03) / Math.max(Math.abs(du), Math.abs(dv), 1e-9)
  return [0.5 + du * t, 0.5 + dv * t]
}

function square(center: UV, area: number, meters: number): UV[] {
  const half = Math.sqrt(area) / 2 / meters
  const [u, v] = center
  return [[u - half, v - half], [u + half, v - half], [u + half, v + half], [u - half, v + half]]
}

/** Cars along the lot's long axis, for scale only. They never show how full a lot is. */
export function parkedCars(ring: UV[], meters: number): UV[][] {
  if (ring.length < 3) return []
  let best = 0,
    axis: UV = [1, 0]
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (length > best) [best, axis] = [length, [(b[0] - a[0]) / length, (b[1] - a[1]) / length]]
  }
  const across: UV = [-axis[1], axis[0]]
  const center = ring.reduce<UV>((sum, p) => [sum[0] + p[0] / ring.length, sum[1] + p[1] / ring.length], [0, 0])
  const along = ring.map((p) => (p[0] - center[0]) * axis[0] + (p[1] - center[1]) * axis[1])
  const width = Math.max(...along) - Math.min(...along)
  // Cars park nose-in, 2.7 m apart, 4.6 m long and 1.9 m wide.
  const gap = 2.7 / meters,
    length = 4.6 / meters,
    breadth = 1.9 / meters
  const count = Math.max(1, Math.min(3, Math.floor(width / gap / 4)))
  const cars: UV[][] = []
  for (let i = 0; i < count; i++) {
    const offset = (i - (count - 1) / 2) * gap * 3
    const [cu, cv] = [center[0] + axis[0] * offset, center[1] + axis[1] * offset]
    const corner = (x: number, y: number): UV => [
      cu + axis[0] * x * breadth / 2 + across[0] * y * length / 2,
      cv + axis[1] * x * breadth / 2 + across[1] * y * length / 2,
    ]
    const car = [corner(-1, -1), corner(1, -1), corner(1, 1), corner(-1, 1)]
    // Irregular lots, such as a loop around an island, can have their centre on grass.
    if (car.every(([u, v]) => within(ring, u, v))) cars.push(car)
  }
  return cars
}

export function trailhead(facilities: Facility[], model: Pick<Surface, 'place'>, meters: number): Site {
  const lots: Lot[] = []
  const props: Prop[] = []
  const outside = new Map<Facility['k'], Facility>()
  const uv = (p: Point): UV => {
    const [u, v] = model.place(p)
    return [u, v]
  }
  for (const f of facilities) {
    const center = uv(f.c)
    if (!inside(center)) {
      if (f.k !== 'kiosk' && !outside.has(f.k)) outside.set(f.k, f)
      continue
    }
    const label = (f.name && f.k !== 'kiosk' ? f.name + ' · ' : '') + facilityLabel(f)
    if (f.k === 'parking') {
      const area = f.n ? ((f.n[0] + f.n[1]) / 2) * STALL : 400
      const ring = f.g && f.g.length >= 3 ? f.g.map(uv) : square(center, area, meters)
      lots.push({ ring, center, surface: f.s, label, cars: parkedCars(ring, meters) })
    } else {
      props.push({ kind: standing(f)!, u: center[0], v: center[1], label })
    }
  }
  const signs: UV[] = []
  for (const [kind, f] of outside) {
    let [u, v] = rimPoint(uv(f.c))
    // Signs pointing the same way stand side by side along the rim.
    const alongV = Math.abs(u - 0.5) > Math.abs(v - 0.5)
    while (signs.some(([a, b]) => Math.hypot(a - u, b - v) < 0.045)) {
      if (alongV) v = v > 0.5 ? v - 0.05 : v + 0.05
      else u = u > 0.5 ? u - 0.05 : u + 0.05
    }
    signs.push([u, v])
    const glyph = kind === 'parking' ? 'P' : kind === 'toilet' ? 'WC' : 'water'
    props.push({ kind: 'sign', u, v, glyph, label: facilityLabel(f) + ' · past this edge of the view' })
  }
  return { lots, props, scale: propScale(meters), meters }
}

function within(ring: UV[], x: number, y: number) {
  let hit = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[i], ring[j]]
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit
  }
  return hit
}

/** Whether a plant at (u, v) would stand on a lot or crowd a prop. */
export function blocked(site: Site, u: number, v: number) {
  const reach = (p: Prop) => Math.max(site.scale * 0.9, (modelReach(p.kind) * site.scale) / 3 + site.scale * 0.5)
  if (site.props.some((p) => p.kind !== 'sign' && Math.hypot(p.u - u, p.v - v) < reach(p))) return true
  // Leave a margin around each lot, about one eighth of its size.
  return site.lots.some(({ ring, center: [cu, cv] }) => within(ring, cu + (u - cu) / 1.15, cv + (v - cv) / 1.15))
}

const lotColors = {
  light: { paved: '#5f6366', gravel: '#b9ad9c', dirt: '#b98f62', none: '#a59a86', line: '#f6efdc', edge: '#5b4936' },
  dark: { paved: '#2c3540', gravel: '#5f6670', dirt: '#6a5644', none: '#545a5e', line: '#c9cfc8', edge: '#0d1a28' },
}
const carColors = ['#b0553f', '#4f7f86', '#d8c79d', '#56664a']

export function drawLots(
  ctx: CanvasRenderingContext2D,
  site: Site,
  model: Pick<Surface, 'height'>,
  project: (u: number, v: number, h: number) => XY,
  ratio: number,
  dark: boolean,
): Spot[] {
  const colors = dark ? lotColors.dark : lotColors.light
  const spots: Spot[] = []
  const lift = (u: number, v: number) => project(u, v, model.height(u, v) + 0.0006)
  for (const [index, lot] of site.lots.entries()) {
    let ring = lot.ring
    let screen = ring.map(([u, v]) => lift(u, v))
    const extent = Math.max(
      Math.max(...screen.map((p) => p.x)) - Math.min(...screen.map((p) => p.x)),
      Math.max(...screen.map((p) => p.y)) - Math.min(...screen.map((p) => p.y)),
    )
    // A lot stays at least 12 CSS pixels across so it reads at any zoom.
    const grow = Math.max(1, (12 * ratio) / Math.max(extent, 1e-6))
    const [cu, cv] = lot.center
    const scaled = (p: UV): UV => [cu + (p[0] - cu) * grow, cv + (p[1] - cv) * grow]
    if (grow > 1) ring = ring.map(scaled)
    // Lots at the edge of the cutout stop at the rim.
    ring = clip(ring)
    if (ring.length < 3) continue
    screen = ring.map(([u, v]) => lift(u, v))
    ctx.save()
    ctx.beginPath()
    for (const p of screen) ctx.lineTo(p.x, p.y)
    ctx.closePath()
    ctx.fillStyle = colors[lot.surface ?? 'none']
    ctx.strokeStyle = colors.edge
    ctx.lineWidth = Math.max(1, ratio * 0.9)
    ctx.lineJoin = 'round'
    if (!lot.surface) ctx.setLineDash([3 * ratio, 2 * ratio])
    ctx.fill()
    ctx.stroke()
    ctx.setLineDash([])
    ctx.clip()
    const center = lift(cu, cv)
    if (lot.surface === 'paved') {
      // Stall stripes 2.7 m apart along the longest side, where they stay apart on screen.
      const [a, b] = longest(ring)
      const pa = lift(...a),
        pb = lift(...b)
      const length = Math.hypot(pb.x - pa.x, pb.y - pa.y)
      const step = length / Math.max(1, (Math.hypot(b[0] - a[0], b[1] - a[1]) * site.meters * grow) / 2.7)
      if (step >= 3 * ratio) {
        ctx.strokeStyle = colors.line
        ctx.lineWidth = Math.max(0.6, ratio * 0.6)
        ctx.globalAlpha = 0.75
        const dx = (pb.x - pa.x) / length,
          dy = (pb.y - pa.y) / length
        const nx = center.x - (pa.x + pb.x) / 2,
          ny = center.y - (pa.y + pb.y) / 2
        for (let t = step; t < length; t += step) {
          const x = pa.x + dx * t,
            y = pa.y + dy * t
          ctx.beginPath()
          ctx.moveTo(x, y)
          ctx.lineTo(x + nx * 0.45, y + ny * 0.45)
          ctx.stroke()
        }
        ctx.globalAlpha = 1
      }
    } else if (lot.surface === 'dirt' || lot.surface === 'gravel') {
      // Tyre tracks curving in from the access road.
      ctx.strokeStyle = dark ? '#00000040' : '#5b402640'
      ctx.lineWidth = Math.max(1, ratio * 1.1)
      for (const offset of [-0.18, 0.18]) {
        ctx.beginPath()
        const s = screen[0],
          e = screen[Math.floor(screen.length / 2)]
        ctx.moveTo(s.x + (center.x - s.x) * offset, s.y + (center.y - s.y) * offset)
        ctx.quadraticCurveTo(center.x + offset * 10 * ratio, center.y, e.x, e.y)
        ctx.stroke()
      }
    }
    ctx.restore()
    // Cars sit on the ground at their real size.
    for (const [i, car] of lot.cars.entries()) {
      const placed = grow > 1 ? car.map(scaled) : car
      if (!placed.every(([u, v]) => u >= 0 && u <= 1 && v >= 0 && v <= 1)) continue
      const corners = placed.map(([u, v]) => lift(u, v))
      ctx.beginPath()
      for (const p of corners) ctx.lineTo(p.x, p.y)
      ctx.closePath()
      ctx.fillStyle = carColors[(index + i) % carColors.length]
      ctx.strokeStyle = dark ? '#0b1620' : '#2c2219'
      ctx.lineWidth = Math.max(0.6, ratio * 0.5)
      ctx.fill()
      ctx.stroke()
    }
    const radius = Math.max(...screen.map((p) => Math.hypot(p.x - center.x, p.y - center.y)))
    spots.push({
      x: center.x / ratio,
      y: center.y / ratio,
      r: Math.max(8, radius / ratio),
      label: lot.label,
      outline: screen.map((p) => ({ x: p.x / ratio, y: p.y / ratio })),
    })
  }
  return spots
}

/** Clip a ring to the unit cutout, one edge at a time. */
export function clip(ring: UV[]): UV[] {
  const edges: [axis: 0 | 1, limit: number, keep: (x: number) => boolean][] = [
    [0, 0, (x) => x >= 0],
    [0, 1, (x) => x <= 1],
    [1, 0, (x) => x >= 0],
    [1, 1, (x) => x <= 1],
  ]
  let out = ring
  for (const [axis, limit, keep] of edges) {
    const input = out
    out = []
    for (let i = 0; i < input.length; i++) {
      const a = input[i],
        b = input[(i + 1) % input.length]
      const inA = keep(a[axis]),
        inB = keep(b[axis])
      if (inA) out.push(a)
      if (inA !== inB) {
        const t = (limit - a[axis]) / (b[axis] - a[axis])
        out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
      }
    }
  }
  return out
}

function longest(ring: UV[]): [UV, UV] {
  let best: [UV, UV] = [ring[0], ring[1]],
    length = -1
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i],
      b = ring[(i + 1) % ring.length]
    const d = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (d > length) [best, length] = [[a, b], d]
  }
  return best
}

type Context = CanvasRenderingContext2D
type V3 = [u: number, v: number, h: number]

/**
 * One box of a trailhead model, in metres from the facility's point. Models
 * line up with the cutout's grid and turn with it, so the same wall faces the
 * same way from every orbit. Mapped facilities carry no building orientation.
 */
type Part = {
  x?: number
  y?: number
  w: number
  d: number
  /** Bottom above the ground, and height. Parts on the ground reach down to the slope. */
  z?: number
  h: number
  color: string
  /** A pitched roof whose ridge runs along u or v, or a flat top in its own colour. */
  roof?: { along: 'u' | 'v'; rise: number; eave: number; color: string }
  top?: string
  /** Doors on the +v wall, by offset along it in metres. */
  doors?: { at: number; w: number; h: number; color: string }[]
}

// Real sizes in metres; the scene enlarges them all by the same factor as the trees.
const models: Record<Exclude<Standing, 'sign'>, Part[]> = {
  restroom: [{
    w: 5.2, d: 3.4, h: 2.7, color: '#d9c39a', roof: { along: 'u', rise: 1, eave: 0.3, color: '#6a5a4e' },
    doors: [{ at: -1.2, w: 0.9, h: 2, color: '#5f7a6f' }, { at: 1.2, w: 0.9, h: 2, color: '#5f7a6f' }],
  }],
  outhouse: [
    { w: 1.5, d: 1.5, h: 2.2, color: '#a8733f', roof: { along: 'v', rise: 0.45, eave: 0.2, color: '#5a3b27' },
      doors: [{ at: 0, w: 0.75, h: 1.8, color: '#74492b' }] },
    { x: 0.45, y: -0.45, w: 0.16, d: 0.16, z: 2.2, h: 0.8, color: '#4d5357' },
  ],
  portable: [{
    w: 1.25, d: 1.25, h: 2.3, color: '#4f93a1', top: '#e6e2d3',
    doors: [{ at: 0, w: 0.8, h: 1.95, color: '#3a7684' }],
  }],
  kiosk: [
    { x: -0.85, w: 0.14, d: 0.14, h: 2.3, color: '#6b4a2f' },
    { x: 0.85, w: 0.14, d: 0.14, h: 2.3, color: '#6b4a2f' },
    { w: 1.9, d: 0.12, z: 0.9, h: 1.25, color: '#efe3c2' },
    { w: 2.1, d: 0.5, z: 2.3, h: 0.04, color: '#5a3b27', roof: { along: 'u', rise: 0.35, eave: 0.1, color: '#5a3b27' } },
  ],
  // A pedestal drinking fountain.
  spigot: [
    { w: 0.34, d: 0.34, h: 0.85, color: '#7f8d92' },
    { w: 0.62, d: 0.48, z: 0.85, h: 0.14, color: '#a7b6ba', top: '#4fa7d8' },
  ],
}

/** The height of a prop's model in metres, for its badge and hover target. */
export function modelHeight(kind: Standing) {
  if (kind === 'sign') return 0
  return Math.max(...models[kind].map((p) => (p.z ?? 0) + p.h + (p.roof?.rise ?? 0)))
}

/** Half the widest span of a prop's model in metres, to keep plants off it. */
export function modelReach(kind: Standing) {
  if (kind === 'sign') return 0
  return Math.max(...models[kind].map((p) => Math.hypot(Math.abs(p.x ?? 0) + p.w / 2, Math.abs(p.y ?? 0) + p.d / 2)))
}

const ink = '#2c2219'

function shade(hex: string, light: number, dark: boolean) {
  const n = parseInt(hex.slice(1), 16)
  const night = [10, 32, 52]
  return '#' + [16, 8, 0].map((bit, i) => {
    let c = ((n >> bit) & 255) * light
    if (dark) c = c * 0.56 + night[i] * 0.44
    return Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, '0')
  }).join('')
}

function hull(points: XY[]) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y)
  const cross = (o: XY, a: XY, b: XY) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x)
  const half = (list: XY[]) => {
    const out: XY[] = []
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop()
      out.push(p)
    }
    out.pop()
    return out
  }
  return [...half(sorted), ...half([...sorted].reverse())]
}

export type Placed = {
  /** Draws the model, back faces first, in canvas pixels. */
  draw: (ctx: Context) => void
  /** A soft shadow cast away from the sun, drawn on the ground beneath the plants. */
  shadow: (ctx: Context) => void
  /** The top of the model, where its badge stem starts, and a hover target. */
  top: XY
  spot: { x: number; y: number; r: number }
}

/**
 * A trailhead model in true 3D. Walls facing the camera are drawn, lit by the
 * sun like the terrain, so it turns with the scene instead of a flat card
 * turning to face the viewer.
 */
export function placeModel(
  prop: Prop,
  scale: number,
  model: Pick<Surface, 'height' | 'sun' | 'dark'>,
  project: (u: number, v: number, h: number) => XY,
  depth: (u: number, v: number) => number,
  line: number,
): Placed | undefined {
  if (prop.kind === 'sign') return undefined
  const { sun, dark } = model
  // Cutout units per metre, matching the trees: 3 m spans `scale`.
  const m = scale / 3
  const ground = model.height(prop.u, prop.v)
  const facing = (nu: number, nv: number) => depth(prop.u + nu, prop.v + nv) - depth(prop.u, prop.v) > 1e-12
  const light = ([nu, nv, nh]: V3) => {
    const length = Math.hypot(nu, nv, nh) || 1
    const lit = Math.max(0, (nu * sun.east + nv * sun.south + nh * sun.up) / length)
    return 0.66 + 0.4 * lit * sun.direct + 0.08 * sun.daylight
  }
  // Faces in painting order. A box's camera-facing walls never overlap one another.
  const polys: { points: XY[]; fill: string }[] = []
  const at = (x: number, y: number, z: number | 'ground'): V3 => {
    const u = prop.u + x * m,
      v = prop.v + y * m
    return [u, v, z === 'ground' ? Math.min(model.height(u, v), ground) : ground + z * m]
  }
  const face = (corners: V3[], color: string, normal: V3) =>
    polys.push({ points: corners.map((c) => project(...c)), fill: shade(color, light(normal), dark) })
  const footprints: V3[] = []
  let height = 0
  for (const part of models[prop.kind]) {
    const x0 = (part.x ?? 0) - part.w / 2, x1 = (part.x ?? 0) + part.w / 2
    const y0 = (part.y ?? 0) - part.d / 2, y1 = (part.y ?? 0) + part.d / 2
    const z0 = part.z ?? 0, z1 = z0 + part.h
    height = Math.max(height, z1 + (part.roof?.rise ?? 0))
    const xy: [number, number][] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
    const bottom = xy.map(([x, y]) => at(x, y, z0 ? z0 : 'ground'))
    const top = xy.map(([x, y]) => at(x, y, z1))
    if (!z0) footprints.push(...bottom)
    footprints.push(...top)
    // Walls: -v, +u, +v, -u. Parts are drawn in list order, bottom to top.
    const normals: [number, number][] = [[0, -1], [1, 0], [0, 1], [-1, 0]]
    const ridge = part.roof && (part.roof.along === 'u' ? [0, 2] : [1, 3])
    for (let i = 0; i < 4; i++) {
      const [nu, nv] = normals[i]
      if (!facing(nu, nv)) continue
      const j = (i + 1) % 4
      const wall = [bottom[i], bottom[j], top[j], top[i]]
      // Gable ends rise to the ridge.
      if (part.roof && !ridge!.includes(i)) {
        const mid = at((xy[i][0] + xy[j][0]) / 2, (xy[i][1] + xy[j][1]) / 2, z1 + part.roof.rise)
        wall.splice(3, 0, mid)
      }
      face(wall, part.color, [nu, nv, 0])
      for (const door of i === 2 ? part.doors ?? [] : []) {
        const a = (part.x ?? 0) + door.at - door.w / 2, b = a + door.w
        const corners = [at(a, y1, z0 || 'ground'), at(b, y1, z0 || 'ground'), at(b, y1, z0 + door.h), at(a, y1, z0 + door.h)]
        face(corners, door.color, [0, 1, 0])
      }
    }
    if (part.roof) {
      const { along, rise, eave, color } = part.roof
      const e = eave
      const peak = z1 + rise
      // Two slopes meeting at the ridge, the one further from the camera first.
      const slopes: [V3[], V3][] = along === 'u'
        ? [
            [[at(x0 - e, y0 - e, z1), at(x1 + e, y0 - e, z1), at(x1 + e, (y0 + y1) / 2, peak), at(x0 - e, (y0 + y1) / 2, peak)],
              [0, -rise, part.d / 2]],
            [[at(x0 - e, y1 + e, z1), at(x1 + e, y1 + e, z1), at(x1 + e, (y0 + y1) / 2, peak), at(x0 - e, (y0 + y1) / 2, peak)],
              [0, rise, part.d / 2]],
          ]
        : [
            [[at(x0 - e, y0 - e, z1), at(x0 - e, y1 + e, z1), at((x0 + x1) / 2, y1 + e, peak), at((x0 + x1) / 2, y0 - e, peak)],
              [-rise, 0, part.w / 2]],
            [[at(x1 + e, y0 - e, z1), at(x1 + e, y1 + e, z1), at((x0 + x1) / 2, y1 + e, peak), at((x0 + x1) / 2, y0 - e, peak)],
              [rise, 0, part.w / 2]],
          ]
      slopes.sort((a, b) => (facing(a[1][0], a[1][1]) ? 1 : 0) - (facing(b[1][0], b[1][1]) ? 1 : 0))
      for (const [corners, normal] of slopes) face(corners, color, normal)
    } else face(top, part.top ?? part.color, [0, 0, 1])
  }
  const base = project(prop.u, prop.v, ground)
  const crown = project(prop.u, prop.v, ground + height * m)
  const screenPoints = polys.flatMap((p) => p.points)
  const radius = Math.max(...screenPoints.map((p) => Math.hypot(p.x - (base.x + crown.x) / 2, p.y - (base.y + crown.y) / 2)))
  return {
    top: crown,
    spot: { x: (base.x + crown.x) / 2, y: (base.y + crown.y) / 2, r: radius },
    draw(ctx) {
      ctx.save()
      ctx.lineJoin = 'round'
      ctx.lineWidth = line
      ctx.strokeStyle = dark ? '#0b1620' : ink
      for (const { points, fill } of polys) {
        ctx.beginPath()
        for (const p of points) ctx.lineTo(p.x, p.y)
        ctx.closePath()
        ctx.fillStyle = fill
        ctx.fill()
        ctx.stroke()
      }
      ctx.restore()
    },
    shadow(ctx) {
      if (sun.up <= 0.02 || sun.direct <= 0.05) return
      const cast = footprints.map(([u, v, h]) => {
        const rise = Math.max(0, h - ground)
        const length = Math.min(rise / sun.up, 0.088)
        const a = u - sun.east * length,
          b = v - sun.south * length
        return project(a, b, model.height(Math.min(1, Math.max(0, a)), Math.min(1, Math.max(0, b))))
      })
      const outline = hull(cast)
      if (outline.length < 3) return
      ctx.save()
      ctx.globalAlpha = sun.direct * 0.29
      ctx.fillStyle = '#142f37'
      ctx.beginPath()
      for (const p of outline) ctx.lineTo(p.x, p.y)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    },
  }
}

// Map badges use the same pictograms as the trailhead chips on the trail page
// (Lucide circle-parking, toilet, droplet and info, ISC licence), on a brown
// recreation-sign disc. They always face the reader, like labels on a map.
type Glyph = 'parking' | 'toilet' | 'water' | 'info'
const glyphPaths: Record<Glyph, string[]> = {
  parking: ['M9 17V7h4a3 3 0 0 1 0 6H9'],
  toilet: [
    'M7 12h13a1 1 0 0 1 1 1 5 5 0 0 1-5 5h-.598a.5.5 0 0 0-.424.765l1.544 2.47a.5.5 0 0 1-.424.765H5.402a.5.5 0 0 1-.424-.765L7 18',
    'M8 18a5 5 0 0 1-5-5V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8',
  ],
  water: ['M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5S5 13 5 15a7 7 0 0 0 7 7'],
  info: ['M12 16v-4', 'M12 8h.01'],
}
const compiled = new Map<Glyph, Path2D[]>()

export function glyphFor(prop: Pick<Prop, 'kind' | 'glyph'>): Glyph {
  if (prop.kind === 'sign') return prop.glyph === 'P' ? 'parking' : prop.glyph === 'WC' ? 'toilet' : 'water'
  return prop.kind === 'spigot' ? 'water' : prop.kind === 'kiosk' ? 'info' : 'toilet'
}

/** Only parking and toilets get badges; fountains and info boards stand as models alone, to keep the scene uncluttered. */
export const badged = (glyph: Glyph) => glyph === 'parking' || glyph === 'toilet'

/** A facility to mark: its ground point, where its stem starts (a model's top), and an outward direction past the rim. */
type Circle = { x: number; y: number; r: number }

export type Badge = { ground: XY; top: XY; glyph: Glyph; label: string; beyond?: XY }
type Group = { members: Badge[]; glyph: Glyph; label: string; top: XY; ground: XY; beyond?: XY }

/**
 * Facilities of one kind that crowd together share a badge, with a stem to
 * each, so three neighbouring lots read as parking rather than as a stack.
 */
export function groupBadges(badges: Badge[], reach: number): Group[] {
  const groups: Group[] = []
  for (const badge of badges) {
    const group = groups.find((g) => g.glyph === badge.glyph && !g.beyond === !badge.beyond
      && g.members.some((m) => Math.hypot(m.ground.x - badge.ground.x, m.ground.y - badge.ground.y) < reach))
    if (group) group.members.push(badge)
    else groups.push({ members: [badge], glyph: badge.glyph, label: '', top: badge.top, ground: badge.ground, beyond: badge.beyond })
  }
  for (const group of groups) {
    const { members } = group
    group.label = members.map((m) => m.label).join('; ')
    group.top = { x: members.reduce((s, m) => s + m.top.x, 0) / members.length, y: Math.min(...members.map((m) => m.top.y)) }
    group.ground = { x: group.top.x, y: Math.max(...members.map((m) => m.ground.y)) }
  }
  return groups
}

/**
 * Lays badges out above their facilities, sliding a crowded one sideways and
 * then up so none overlap. Each keeps its stems to the spots it marks.
 */
export function layoutBadges(groups: Group[], radius: number, stem: number, avoid: Circle[] = []) {
  const placed: XY[] = []
  const step = radius * 2.35
  const clear = (p: XY) => avoid.every((c) => Math.hypot(c.x - p.x, c.y - p.y) >= c.r + radius)
  return [...groups].sort((a, b) => b.ground.y - a.ground.y).map((group) => {
    const y0 = group.top.y - stem - radius
    let at = { x: group.top.x, y: y0 }
    search: for (let row = 0; row < 6; row++) {
      for (const shift of [0, 1, -1, 2, -2]) {
        const candidate = { x: group.top.x + shift * step, y: y0 - row * step }
        if (placed.every((p) => Math.hypot(p.x - candidate.x, p.y - candidate.y) >= step - 0.5) && clear(candidate)) {
          at = candidate
          break search
        }
      }
    }
    placed.push(at)
    return { ...group, at }
  })
}

/** Badges keep clear of the `avoid` circles, the buildings, so none hides a model. */
export function drawBadges(ctx: Context, badges: Badge[], ratio: number, dark: boolean, avoid: Circle[] = []): Spot[] {
  const radius = 9.5 * ratio
  const laid = layoutBadges(groupBadges(badges, radius * 3.2), radius, 7 * ratio, avoid)
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const stemColor = dark ? '#f3e2b3d9' : '#2c2219d9'
  // Stems first, so no stem crosses a badge. A stem starts on the ground for
  // lots and rim signs, with a dot, and on the roof for buildings.
  for (const { members, at } of laid) {
    for (const { ground, top } of members) {
      ctx.beginPath()
      ctx.moveTo(top.x, top.y)
      ctx.lineTo(at.x, at.y + radius * 0.9)
      ctx.strokeStyle = stemColor
      ctx.lineWidth = 1.3 * ratio
      ctx.stroke()
      if (ground.x === top.x && ground.y === top.y) {
        ctx.beginPath()
        ctx.ellipse(ground.x, ground.y, 2.6 * ratio, 1.5 * ratio, 0, 0, Math.PI * 2)
        ctx.fillStyle = stemColor
        ctx.fill()
      }
    }
  }
  for (const { at, glyph, beyond } of laid) {
    ctx.save()
    ctx.translate(at.x, at.y)
    ctx.shadowColor = '#0000004d'
    ctx.shadowBlur = 3 * ratio
    ctx.shadowOffsetY = 1 * ratio
    ctx.beginPath()
    ctx.arc(0, 0, radius, 0, Math.PI * 2)
    ctx.fillStyle = '#5a3d27'
    ctx.fill()
    ctx.shadowColor = 'transparent'
    ctx.lineWidth = 1.4 * ratio
    ctx.strokeStyle = '#f6ecd2'
    if (beyond) ctx.setLineDash([2.4 * ratio, 1.9 * ratio])
    ctx.beginPath()
    ctx.arc(0, 0, radius - 2 * ratio, 0, Math.PI * 2)
    ctx.stroke()
    ctx.setLineDash([])
    ctx.lineWidth = 1 * ratio
    ctx.strokeStyle = '#2c2219'
    ctx.beginPath()
    ctx.arc(0, 0, radius, 0, Math.PI * 2)
    ctx.stroke()
    if (beyond) {
      // A notch on the rim points past the edge of the view.
      const angle = Math.atan2(beyond.y, beyond.x)
      ctx.rotate(angle)
      ctx.beginPath()
      ctx.moveTo(radius + 6 * ratio, 0)
      ctx.lineTo(radius + 0.5 * ratio, -4.5 * ratio)
      ctx.lineTo(radius + 0.5 * ratio, 4.5 * ratio)
      ctx.closePath()
      ctx.fillStyle = '#5a3d27'
      ctx.fill()
      ctx.stroke()
      ctx.rotate(-angle)
    }
    if (!compiled.has(glyph)) compiled.set(glyph, glyphPaths[glyph].map((d) => new Path2D(d)))
    const size = (radius * 1.12) / 24
    ctx.scale(size, size)
    ctx.translate(-12, -12)
    ctx.strokeStyle = '#f6ecd2'
    ctx.lineWidth = glyph === 'parking' ? 3 : 2.3
    for (const path of compiled.get(glyph)!) ctx.stroke(path)
    ctx.restore()
  }
  ctx.restore()
  return laid.map(({ at, label }) => ({ x: at.x / ratio, y: at.y / ratio, r: (radius + 3 * ratio) / ratio, label }))
}
