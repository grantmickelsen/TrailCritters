import type { Surface } from './terrain'
import type { Kind } from './ecology'
import { blocked, placeModel, type Placed, type Prop, type Site } from './props'
type XY = { x: number; y: number }
type Context = CanvasRenderingContext2D

// Draw little two-tone cut-paper silhouettes once per view, then shear the
// crowns around their roots. Drawing full paths per plant per frame is costly.
function sprite(
  kind: Kind,
  lit: boolean,
  dry: boolean,
  gold: boolean,
  snow: boolean,
  arid: boolean,
  dark: boolean,
) {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 72
  const ctx = c.getContext('2d')!
  ctx.translate(64, 68)
  ctx.scale(60, 60)
  const pine = kind === 'pine' || kind === 'redwood'
  const low = kind === 'grass' || kind === 'fern'
  const rock = kind === 'stone'
  const [shade, light] = rock
    ? arid
      ? ['#995d3c', '#f7c481']
      : ['#78736d', '#e0d8bf']
    : gold
      ? ['#994222', '#f9ab35']
      : pine
        ? kind === 'redwood'
          ? ['#17463e', '#44856a']
          : ['#234e40', '#69994f']
        : low
          ? dry
            ? ['#866237', '#f7d171']
            : ['#456c34', '#bed65e']
          : dry
            ? ['#575835', '#a7a253']
            : ['#275441', '#81a644']
  function shape(color: string, ...xy: number[]) {
    ctx.fillStyle = color
    ctx.beginPath()
    for (let i = 0; i < xy.length; i += 2) ctx.lineTo(xy[i], -xy[i + 1])
    ctx.fill()
  }
  function oval(color: string, x: number, y: number, rx: number, ry: number) {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.ellipse(x, -y, rx, ry, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  if (rock) {
    shape(shade, -0.86, 0.1, -0.57, 0.57, -0.12, 0.86, 0.46, 0.74, 0.81, 0.25, 0.42, 0)
    shape(light, -0.12, 0.86, 0.46, 0.74, 0.81, 0.25, 0.02, 0.32)
    shape(
      snow ? '#f3f9f8' : arid ? '#ffe3a0' : '#fff2da',
      -0.57,
      0.57,
      -0.12,
      0.86,
      0.46,
      0.74,
      0.02,
      0.56,
    )
  } else if (kind === 'fern') {
    for (const lean of [-0.84, -0.39, 0.14, 0.61, 0.91]) {
      const top = 1 - Math.abs(lean) * 0.49
      const color = lean > 0 ? '#8aba66' : '#467d4c'
      shape(color, -0.035, 0, lean, top, 0.035, 0)
      for (let j = 1; j < 5; j++) {
        const t = j / 5
        const x = lean * t,
          y = top * t
        const tip = 0.15 * (1 - t / 2)
        for (const sign of [-1, 1]) shape(color, x, y - 0.08, x + sign * tip, y + 0.08, x, y)
      }
    }
  } else if (low) {
    for (let i = -3; i <= 3; i++) {
      const x = i * 0.27,
        y = 1 - Math.abs(i) * 0.17
      shape(
        i % 2 === 0 ? light : shade,
        -0.07,
        0,
        x * 0.64 - 0.1,
        y * 0.7,
        x,
        y,
        x * 0.64 + 0.07,
        y * 0.57,
        0.08,
        0,
      )
    }
  } else if (kind === 'joshua') {
    ctx.strokeStyle = '#694730'
    ctx.lineCap = 'round'
    ctx.lineWidth = 0.095
    ctx.beginPath()
    ctx.moveTo(0, 0)
    ctx.lineTo(-0.02, -0.76)
    for (const [x, y] of [
      [-0.25, 0.57],
      [0.25, 0.69],
    ]) {
      ctx.moveTo(0, -y + 0.31)
      ctx.lineTo(x, -y + 0.17)
      ctx.lineTo(x, -y)
    }
    ctx.stroke()
    for (const [x, y] of [
      [-0.25, 0.57],
      [0.25, 0.69],
      [-0.02, 0.82],
    ]) {
      for (let i = -3; i <= 3; i++)
        shape(
          i < 0 ? shade : light,
          x - 0.045,
          y - 0.04,
          x + Math.sin(i * 0.57) * 0.18,
          y + Math.cos(i * 0.57) * 0.18,
          x + 0.05,
          y - 0.05,
        )
    }
  } else if (pine) {
    if (kind === 'redwood') ctx.scale(0.68, 1)
    shape('#684934', -0.054, 0, -0.025, 0.73, 0.025, 0.73, 0.054, 0)
    const base = kind === 'redwood' ? 0.26 : 0.13
    for (let j = 0; j < 3; j++) {
      const w = 0.32 - j * 0.068,
        y = base + (j * (0.65 - base)) / 2,
        top = j === 2 ? 1 : y + 0.43
      shape(shade, -w, y, 0, top, w, y, 0, y + 0.045)
      shape(light, 0, y + 0.045, 0, top, w, y)
      if (snow)
        shape(
          '#e1f1ed',
          -w * 0.69,
          top - (top - y) * 0.69,
          0,
          top,
          w * 0.59,
          top - (top - y) * 0.59,
          0,
          top - 0.15,
        )
    }
  } else {
    const shrub = kind === 'scrub'
    if (shrub) ctx.scale(1.36, 1)
    shape('#67472c', -0.065, 0, -0.035, 0.44, -0.32, 0.64, 0, 0.51, 0.31, 0.69, 0.05, 0.4, 0.07, 0)
    oval(shade, -0.26, 0.55, 0.32, 0.27)
    oval(shade, 0.03, 0.69, 0.39, 0.31)
    oval(shade, 0.3, 0.53, 0.27, 0.28)
    oval(light, 0.22, 0.71, 0.28, 0.22)
    oval(light, 0.39, 0.56, 0.19, 0.17)
    if (shrub) oval(shade, -0.18, 0.32, 0.42, 0.23)
    if (snow) oval('#e5f3ee', 0.01, 0.9, 0.29, 0.1)
  }
  if (!lit || dark) {
    ctx.globalCompositeOperation = 'source-atop'
    ctx.fillStyle = dark ? '#0a203469' : '#12354a45'
    ctx.fillRect(-2, -2, 4, 3)
  }
  return c
}

export function foliage(
  ctx: Context,
  model: Surface,
  project: (u: number, v: number, h: number) => XY,
  depth: (u: number, v: number) => number,
  /** True when the ground at a point is behind a nearer ridge on screen. */
  hidden: (u: number, v: number, at: XY) => boolean,
  side: number,
  sunRight: number,
  windRight: number,
  windNear: number,
  site?: Site,
) {
  const { cells, wind } = model.environment
  const { size, sun, dark } = model
  const atlas = new Map<string, HTMLCanvasElement>()
  const plants: {
    img?: HTMLCanvasElement
    /** A trailhead model, drawn in canvas pixels instead of as a sprite. */
    draw?: (ctx: Context) => void
    p: XY
    k: number
    flip: number
    depth: number
    along: number
    flex: number
    phase: number
  }[] = []
  let seed = 811
  const random = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296
  ctx.save()
  ctx.lineCap = 'round'
  for (let i = 0; i < 410; i++) {
    const x = 0.04 + random() * 0.92,
      y = 0.04 + random() * 0.92
    for (let j = 0; j < 3; j++) {
      const u = x + (random() - 0.5) * 0.073,
        v = y + (random() - 0.5) * 0.073
      const chance = random(),
        variant = random(),
        scale = 0.75 + random() * 0.53
      const index = Math.round(v * (size - 1)) * size + Math.round(u * (size - 1))
      const cell = cells[index]
      let kind: Kind = cell.kind
      if (kind === 'bare' || (model.waterAt?.(u, v) ?? 0) >= 0.5) continue
      if (site && blocked(site, u, v)) continue
      if (kind === 'stone' && cell.material === 'sand') continue
      if (chance > 0.11 + cell.density * 0.83) continue
      if (kind === 'mixed') kind = variant < 0.53 ? 'pine' : 'oak'
      if (kind === 'joshua' && variant > 0.24) kind = 'scrub'
      if (kind === 'redwood' && variant < 0.2) kind = 'fern'
      if (kind === 'scrub' && variant < 0.23) kind = 'grass'
      if (kind === 'grass' && cell.wet && variant < 0.3) kind = 'fern'
      const low = kind === 'grass' || kind === 'fern',
        shrub = kind === 'scrub',
        rock = kind === 'stone'
      if ((low || shrub) && cell.snow > variant * (low ? 0.65 : 1.25)) continue
      const h =
        scale *
        (rock
          ? 0.009 + variant * 0.006
          : low
            ? 0.009 + Math.min(1, cell.height) * 0.006
            : shrub
              ? 0.012 + Math.min(cell.height, 3) * 0.003
              : kind === 'joshua'
                ? 0.035
                : 0.018 + Math.min(45, cell.height) * 0.00085)
      const p = project(u, v, model.height(u, v))
      if (hidden(u, v, p)) continue
      const direct = model.vertices[index].direct
      if (direct > 0.05) {
        const length = Math.min(h / sun.up, 0.088)
        const a = Math.min(1, Math.max(0, u - sun.east * length))
        const b = Math.min(1, Math.max(0, v - sun.south * length))
        const end = project(a, b, model.height(a, b))
        ctx.globalAlpha = direct * 0.29
        ctx.strokeStyle = '#142f37'
        ctx.lineWidth = h * side * (rock || shrub ? 0.76 : 0.26)
        ctx.beginPath()
        ctx.moveTo(p.x, p.y)
        ctx.lineTo(end.x, end.y)
        ctx.stroke()
      }
      const flags = [
        direct > 0.25,
        cell.green < 0.48,
        cell.autumn > variant,
        cell.snow > 0.42,
        cell.arid,
        dark,
      ] as const
      const key = kind + flags.map(Number).join('')
      if (!atlas.has(key)) atlas.set(key, sprite(kind, ...flags))
      const img = atlas.get(key)!
      const k = (h * side) / 60
      const flip = sunRight < 0 ? -1 : 1
      if (rock) {
        ctx.globalAlpha = 1
        ctx.drawImage(img, p.x - k * 64, p.y - k * 68, k * 128, k * 72)
      } else {
        plants.push({
          img,
          p,
          k,
          flip,
          depth: depth(u, v),
          along: wind.east * (u - 0.5) + wind.south * (v - 0.5),
          flex: low ? 0.76 : shrub ? 0.36 : kind === 'joshua' ? 0.09 : kind === 'redwood' ? 0.105 : 0.19,
          phase: variant * 6.28,
        })
      }
    }
  }
  ctx.restore()
  // Trailhead models stand among the plants and share their depth order.
  const models: { prop: Prop; placed: Placed }[] = []
  for (const prop of site?.props ?? []) {
    if (hidden(prop.u, prop.v, project(prop.u, prop.v, model.height(prop.u, prop.v)))) continue
    const placed = placeModel(prop, site!.scale, model, project, depth, Math.max(0.7, side * 0.0011))
    if (!placed) continue
    placed.shadow(ctx)
    models.push({ prop, placed })
    plants.push({ draw: placed.draw, p: placed.top, k: 1, flip: 1, depth: depth(prop.u, prop.v), along: 0, flex: 0, phase: 0 })
  }
  plants.sort((a, b) => a.depth - b.depth)
  return {
    models,
    moving: plants.length > 0 && wind.peak > 0,
    paint: (target: Context, t: number) => {
      target.save()
      for (const { img, draw, p, k, flip, along, flex, phase } of plants) {
        if (draw) {
          target.setTransform(1, 0, 0, 1, 0, 0)
          draw(target)
          continue
        }
        const force = wind.strength(t, along) * flex
        const bend = force * (1 + 0.26 * Math.sin(t * wind.speed * (0.9 + flex) + phase))
        target.setTransform(
          k * flip,
          0,
          -k * windRight * bend,
          k * (1 - windNear * bend * 0.54),
          p.x,
          p.y,
        )
        target.drawImage(img!, -64, -68)
      }
      target.restore()
    },
  }
}
