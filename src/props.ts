import { facilityLabel, type Facility } from './context'
import type { Point } from './model'
import type { Surface } from './terrain'

// Trailhead facilities from Overture, drawn in the same cut-paper style as the
// plants. Lots and parked cars lie on the ground at their true size. Standing
// props share one scale: never smaller than life, and on wider cutouts about
// as tall as a young tree, so an outhouse still reads at the default zoom.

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

/** Sprite pixels per meter. The sprites are 128 by 72 and stand on (64, 68). */
const PX = 20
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
  const reach = site.scale * 0.9
  if (site.props.some((p) => Math.hypot(p.u - u, p.v - v) < reach)) return true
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
const cache = new Map<string, HTMLCanvasElement>()

/** A standing prop, 128 by 72 sprite pixels, 20 to the meter, standing on (64, 68). */
export function propSprite(kind: Standing, dark: boolean, glyph?: Prop['glyph']) {
  const key = kind + Number(dark) + (glyph ?? '')
  const found = cache.get(key)
  if (found) return found
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 72
  const ctx = c.getContext('2d')!
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  const ink = '#2c2219'
  ctx.lineWidth = 1.6
  ctx.strokeStyle = ink
  const shape = (fill: string, points: [number, number][]) => {
    ctx.beginPath()
    for (const [x, y] of points) ctx.lineTo(x, y)
    ctx.closePath()
    ctx.fillStyle = fill
    ctx.fill()
    ctx.stroke()
  }
  const box = (fill: string, x: number, y: number, w: number, h: number) =>
    shape(fill, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]])
  // A soft contact shadow keeps props planted on slopes.
  ctx.fillStyle = '#1b2a2a38'
  ctx.beginPath()
  ctx.ellipse(66, 68, kind === 'restroom' ? 54 : 20, 3.4, 0, 0, Math.PI * 2)
  ctx.fill()
  if (kind === 'outhouse') {
    // 1.3 m wide, 2.6 m to the top of the vent.
    box('#a8733f', 51, 30, 26, 38)
    box('#8a5a32', 70, 30, 7, 38)
    shape('#5a3b27', [[47, 31], [64, 21], [81, 31]])
    box('#7c5130', 56, 38, 11, 30)
    ctx.fillStyle = '#f3dfa7'
    ctx.beginPath()
    ctx.arc(61.5, 43, 2.4, 0.4, Math.PI * 1.6)
    ctx.fill()
    box('#454a4e', 71, 16, 3.4, 12)
  } else if (kind === 'restroom') {
    // A concrete block about 5 m wide and 3 m tall.
    box('#d9c39a', 16, 32, 96, 36)
    box('#bca47c', 90, 32, 22, 36)
    shape('#5e5148', [[10, 33], [26, 20], [102, 20], [118, 33]])
    box('#6c7f74', 30, 42, 14, 26)
    box('#6c7f74', 58, 42, 14, 26)
    ctx.fillStyle = '#f4ecd7'
    ctx.font = '700 7px sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('WC', 51, 39)
  } else if (kind === 'portable') {
    // A plastic unit 1.2 m wide and 2.3 m tall.
    shape('#4f93a1', [[52, 68], [52, 30], [64, 22], [76, 30], [76, 68]])
    box('#3a7684', 69, 30, 7, 38)
    box('#3a7684', 56, 36, 10, 30)
    box('#e9e2c9', 58, 32, 6, 2)
  } else if (kind === 'kiosk') {
    // An information board under a small gable, 1.8 m wide and 2.4 m tall.
    box('#6b4a2f', 47, 40, 4, 28)
    box('#6b4a2f', 77, 40, 4, 28)
    box('#f1e6c8', 45, 28, 38, 20)
    ctx.strokeStyle = '#7f8c6a'
    ctx.lineWidth = 1.2
    ctx.beginPath()
    ctx.moveTo(49, 42)
    ctx.bezierCurveTo(56, 32, 64, 44, 72, 34)
    ctx.lineTo(79, 31)
    ctx.stroke()
    ctx.strokeStyle = ink
    ctx.lineWidth = 1.6
    shape('#5a3b27', [[41, 29], [64, 19], [87, 29]])
  } else if (kind === 'spigot') {
    // A drinking water post about 1 m tall.
    box('#6f7f86', 60, 48, 7, 20)
    shape('#8a9aa0', [[58, 48], [69, 48], [69, 51], [58, 51]])
    box('#4b5a60', 66, 52, 6, 3)
    ctx.fillStyle = '#4fa7d8'
    ctx.beginPath()
    ctx.moveTo(74, 57)
    ctx.quadraticCurveTo(78, 63, 74, 64)
    ctx.quadraticCurveTo(70, 63, 74, 57)
    ctx.fill()
  } else {
    // A brown Forest Service style sign pointing to a facility past the rim.
    box('#6b4a2f', 62, 36, 4, 32)
    box('#6b4a2f', 46, 18, 36, 20)
    ctx.fillStyle = '#f3e2b3'
    ctx.strokeStyle = '#f3e2b3'
    if (glyph === 'water') {
      ctx.beginPath()
      ctx.moveTo(64, 21)
      ctx.quadraticCurveTo(71, 31, 64, 34)
      ctx.quadraticCurveTo(57, 31, 64, 21)
      ctx.fill()
    } else {
      ctx.font = glyph === 'WC' ? '800 12px sans-serif' : '800 16px sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(glyph ?? 'P', 64, 29)
    }
  }
  if (dark) {
    ctx.globalCompositeOperation = 'source-atop'
    ctx.fillStyle = '#0a203470'
    ctx.fillRect(0, 0, 128, 72)
  }
  cache.set(key, c)
  return c
}

/** Height in sprite pixels of each prop, for hover targets. */
export const propHeight: Record<Standing, number> = {
  outhouse: 2.6 * PX,
  restroom: 2.4 * PX,
  portable: 2.3 * PX,
  kiosk: 2.45 * PX,
  spigot: 1 * PX,
  sign: 2.5 * PX,
}
