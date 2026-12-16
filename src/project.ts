import { tilt, type Surface, type TerrainPoint } from './terrain'
import { foliage } from './foliage'
import { atmosphere } from './atmosphere'
import { waterBuffers, waterLayer } from './water'
import { sharedRouteColor } from './model'
import { badged, drawBadges, drawLots, glyphFor, type Badge, type Site, type Spot } from './props'

type Vertex = Surface['vertices'][number] & { x: number; y: number; d: number }
type XY = { x: number; y: number }
export type Camera = { azimuth: number; elevation: number; zoom: number }
export type TerrainReport = { lines: TerrainPoint[][]; anchor: TerrainPoint; color: string }

export const initialCamera: Camera = { azimuth: -Math.PI / 5, elevation: Math.asin(tilt), zoom: 1 }
const initialVertical = Math.cos(initialCamera.elevation)
const initialCos = Math.cos(initialCamera.azimuth)
const initialSin = Math.sin(initialCamera.azimuth)
const initialAcross = initialCos - initialSin

// Interpolate colour and elevation on the same projected triangles. The elevation
// gradient converts distance to a contour into screen pixels, even on steep slopes.
function triangle(
  image: ImageData,
  a: Vertex,
  b: Vertex,
  c: Vertex,
  dark: boolean,
  weight: number,
  buffers: ReturnType<typeof waterBuffers>,
  nearness: Float32Array,
) {
  const bx = b.x - a.x,
    by = b.y - a.y,
    cx = c.x - a.x,
    cy = c.y - a.y
  const area = bx * cy - cx * by
  if (area <= 0) return
  const left = Math.max(0, Math.ceil(Math.min(a.x, b.x, c.x)))
  const right = Math.min(image.width - 1, Math.max(a.x, b.x, c.x))
  const upper = Math.max(0, Math.ceil(Math.min(a.y, b.y, c.y)))
  const lower = Math.min(image.height - 1, Math.max(a.y, b.y, c.y))
  const dzB = b.level - a.level,
    dzC = c.level - a.level
  const grad = Math.hypot(cy * dzB - by * dzC, bx * dzC - cx * dzB) / area
  const pixels = image.data
  for (let y = upper; y <= lower; y++) {
    for (let x = left; x <= right; x++) {
      const u = ((x - a.x) * cy - (y - a.y) * cx) / area
      const v = ((y - a.y) * bx - (x - a.x) * by) / area
      if (u < -1e-6 || v < -1e-6 || u + v > 1.000001) continue
      const level = a.level + dzB * u + dzC * v
      const nearest = Math.round(level)
      const width = nearest % 5 === 0 ? 0.84 : 0.43
      const ink = grad
        ? Math.min(1, Math.max(0, 0.5 + width * weight - Math.abs(level - nearest) / grad))
        : 0
      const offset = (y * image.width + x) * 4
      nearness[offset / 4] = a.d * (1 - u - v) + b.d * u + c.d * v
      if (buffers.elevation) buffers.elevation[offset / 4] = a.h * (1 - u - v) + b.h * u + c.h * v
      if (buffers.lake) {
        const water = buffers.waterAt
          ? buffers.waterAt(a.u * (1 - u - v) + b.u * u + c.u * v, a.v * (1 - u - v) + b.v * u + c.v * v)
          : a.water * (1 - u - v) + b.water * u + c.water * v
        buffers.lake[offset / 4] = 0
        if (water >= 0.5) {
          const light = a.direct * (1 - u - v) + b.direct * u + c.direct * v
          buffers.lake[offset / 4] = 1 + Math.round(light * 254)
          if (buffers.windProjection) {
            const east = a.u * (1 - u - v) + b.u * u + c.u * v - 0.5
            const south = a.v * (1 - u - v) + b.v * u + c.v * v - 0.5
            buffers.windProjection[offset / 4] =
              (east * buffers.wind.east + south * buffers.wind.south) * 32000
          }
          const shoal = (1 - water) * 2
          const ripple = Math.sin(y / (2 * weight) + 0.8 * Math.sin(x / (11 * weight)))
          const brightness = (dark ? 0.58 : 0.81) + light * 0.23 + ripple * 0.031
          pixels[offset] = (47 + shoal * 87) * brightness
          pixels[offset + 1] = (151 + shoal * 60) * brightness
          pixels[offset + 2] = (176 + shoal * 33) * brightness
          pixels[offset + 3] = 255
          continue
        }
      }
      // Fine paper grain anchored to the ground, independent of camera motion.
      const east = Math.floor((a.u * (1 - u - v) + b.u * u + c.u * v) * 410)
      const south = Math.floor((a.v * (1 - u - v) + b.v * u + c.v * v) * 410)
      let grain = (((Math.imul(east, 15485863) ^ Math.imul(south, 32452843)) >>> 16) % 11) - 5
      if (a.material === 'sand') grain += 4 * Math.sin(south * 0.9 + east * 0.13 + Math.sin(east * 0.07))
      else if (a.material === 'badland') grain += 6 * Math.cos(level * 3.2 + Math.sin(east * 0.032))
      else if (a.material === 'rock') grain *= 1.7
      grain *= 1 - 0.75 * a.snow
      for (let k = 0; k < 3; k++) {
        const value = grain + a.rgb[k] * (1 - u - v) + b.rgb[k] * u + c.rgb[k] * v
        pixels[offset + k] = dark ? value + ink * (242 - value) * 0.38 : value * (1 - ink * 0.42)
      }
      pixels[offset + 3] = 255
    }
  }
}

function path(ctx: CanvasRenderingContext2D, points: XY[]) {
  ctx.beginPath()
  for (const point of points) ctx.lineTo(point.x, point.y)
}

function sunDisc(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, up: number) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(radius, radius)
  const glow = ctx.createRadialGradient(0, 0, 0.8, 0, 0, Math.min(4.6, y / radius))
  glow.addColorStop(0, '#ffce57a6')
  glow.addColorStop(1, '#ffba3d00')
  ctx.strokeStyle = up < 0.28 ? '#e67d31' : '#e8a22b'
  ctx.lineWidth = 0.105
  ctx.lineCap = 'round'
  ctx.beginPath()
  for (let i = 0; i < 12; i++) {
    ctx.moveTo(0, 1.29)
    ctx.lineTo(0, i % 2 ? 1.53 : 1.83)
    ctx.rotate(Math.PI / 6)
  }
  ctx.stroke()
  const disc = ctx.createLinearGradient(0, -1, 0, 1)
  disc.addColorStop(0, '#fffbd0')
  disc.addColorStop(1, up < 0.28 ? '#ff9745' : '#ffd04b')
  ctx.fillStyle = disc
  ctx.beginPath()
  ctx.arc(0, 0, 1, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fill()
  ctx.fillStyle = glow
  ctx.fillRect(-5, -5, 10, 10)
  ctx.restore()
}

export function draw(canvas: HTMLCanvasElement, model: Surface, camera: Camera, dragging: boolean,
  reports: TerrainReport[], focusedReport: number | undefined, shared: TerrainPoint[] | undefined, site?: Site) {
  const screen = canvas.getContext('2d')!
  const { vertices, size, routes, landing, dark, sun } = model
  const width = canvas.clientWidth,
    height = canvas.clientHeight
  if (!width || !height) return
  const ratio = Math.min(dragging ? 1 : 2, 1800 / width, 1500 / height)
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  const cos = Math.cos(camera.azimuth),
    sin = Math.sin(camera.azimuth)
  const ground = Math.sin(camera.elevation)
  const vertical = Math.cos(camera.elevation) / initialVertical
  const sunRight = sun.east * cos - sun.south * sin
  const sunNear = sun.east * sin + sun.south * cos
  const depth = (u: number, v: number) => (u - 0.5) * sin + (v - 0.5) * cos
  const base = -0.109
  // Fit to the starting view so the orbit keeps a stable pivot and scale.
  const bottom = (initialAcross * tilt) / 2 - base
  let top = 0
  for (const p of vertices) {
    const initialDepth = (p.u - 0.5) * initialSin + (p.v - 0.5) * initialCos
    top = Math.min(top, initialDepth * tilt - p.h)
  }
  const pivot = -(bottom + top) / 2
  const fit = Math.min((canvas.width * 0.91) / initialAcross, (canvas.height * 0.78) / (bottom - top))
  const side = fit * camera.zoom
  const unit = Math.max(0.62, Math.min(1.25, side / (ratio * 540))) * ratio
  function project(u: number, v: number, h: number): XY {
    return {
      x: canvas.width / 2 + side * ((u - 0.5) * cos - (v - 0.5) * sin),
      y: canvas.height * 0.525 + side * (depth(u, v) * ground - (h - pivot) * vertical),
    }
  }
  const points = vertices.map((p) => ({ ...p, ...project(p.u, p.v, p.h), d: depth(p.u, p.v) }))
  const last = size - 1
  const image = screen.createImageData(canvas.width, canvas.height)
  const buffers = waterBuffers(model, image.width * image.height)
  // How near the camera the visible ground is at each pixel, so trees and
  // props behind a ridge stay hidden instead of painting over it.
  const nearness = new Float32Array(image.width * image.height).fill(-Infinity)
  const hidden = (u: number, v: number, at: XY) => {
    const x = Math.round(at.x), y = Math.round(at.y)
    if (x < 0 || y < 0 || x >= image.width || y >= image.height) return false
    return nearness[y * image.width + x] > depth(u, v) + 0.02
  }
  // Traverse from the back corner towards the camera for correct ridge occlusion.
  for (let j = 0; j < last; j++) {
    const y = cos >= 0 ? j : last - j - 1
    for (let i = 0; i < last; i++) {
      const x = sin >= 0 ? i : last - i - 1
      const k = x + y * size
      const a = points[k],
        b = points[k + 1],
        c = points[k + size],
        d = points[k + size + 1]
      triangle(image, a, b, c, dark, unit, buffers, nearness)
      triangle(image, b, d, c, dark, unit, buffers, nearness)
    }
  }
  screen.putImageData(image, 0, 0)
  const { wind, cloud } = model.environment
  const windRight = wind.east * cos - wind.south * sin
  const windNear = wind.east * sin + wind.south * cos
  const air = atmosphere(canvas, model, windRight, windNear, unit)
  // On phones the Map and theme buttons share the top of the sky.
  const skyWidth =
    width < 550 ? Math.max(0, canvas.width / 2 - ratio * (sunRight < 0 ? 122 : 79)) : canvas.width * 0.39
  const sunX = canvas.width / 2 + sunRight * Math.min(skyWidth, fit * 0.85)
  if (sun.up > 0) {
    // Compress the sky into the headroom above the cutout. Near-side
    // sunlight sits lower than a matching bearing behind the terrain.
    const radius = Math.min(19 * unit, canvas.height * 0.035)
    const sunY = radius * 2 + canvas.height * (1 - sun.up) * (0.085 + 0.036 * sunNear)
    screen.save()
    screen.globalCompositeOperation = 'destination-over'
    screen.globalAlpha = 1 - cloud ** 2 * 0.85
    sunDisc(screen, sunX, sunY, radius, sun.up)
    screen.restore()
  }
  const rim = [project(0, 0, base), project(1, 0, base), project(1, 1, base), project(0, 1, base)]
  screen.save()
  screen.globalCompositeOperation = 'destination-over'
  screen.shadowColor = dark ? '#050f1dd9' : '#51331e70'
  screen.shadowOffsetX = -side * 0.048 * sunRight * sun.direct
  screen.shadowOffsetY = side * (0.022 - 0.037 * sunNear * sun.direct)
  screen.shadowBlur = side * 0.047
  path(screen, rim)
  screen.fillStyle = dark ? '#142332' : '#826046'
  screen.fill()
  screen.restore()
  const water = waterLayer(screen, model, project, buffers, side, unit, sunX, windRight, windNear, ground)
  function layer() {
    const copy = document.createElement('canvas')
    copy.width = canvas.width
    copy.height = canvas.height
    return copy.getContext('2d')!
  }
  let ctx = screen
  // The two exposed cuts share a continuous series of sediment bands.
  const front = cos >= 0 ? last : 0,
    right = sin >= 0 ? last : 0
  const edges = [
    Array.from({ length: size }, (_, i) => points[front * size + i]),
    Array.from({ length: size }, (_, i) => points[i * size + right]),
  ]
  ctx.lineJoin = 'round'
  for (const [index, edge] of edges.entries()) {
    const facing = index ? sun.east * (right ? 1 : -1) : sun.south * (front ? 1 : -1)
    const palette = dark
      ? ['#213447', '#405861', '#334754', '#57685f', '#425b5a', '#91a477']
      : ['#754638', '#c17548', '#ae603e', '#dc9153', '#edb569', '#f6d589']
    const cuts = [1, 0.91, 0.8, 0.68, 0.48, 0.1, 0]
    const layer = (fraction: number) =>
      edge.map((p) => {
        const h = p.h * (1 - fraction) + base * fraction
        const bend = Math.sin((p.u + p.v) * 8 + fraction * 4) * 0.009 * Math.sin(fraction * Math.PI)
        return project(p.u, p.v, h + bend)
      })
    for (let i = 0; i < palette.length; i++) {
      path(ctx, [...layer(cuts[i]), ...layer(cuts[i + 1]).reverse()])
      ctx.closePath()
      ctx.fillStyle = ctx.strokeStyle = palette[i]
      ctx.lineWidth = 1.25
      ctx.stroke()
      ctx.fill()
    }
    path(ctx, [...edge, ...layer(1).reverse()])
    ctx.closePath()
    ctx.globalAlpha = 0.32 + (1 - sun.daylight) * 0.12 - Math.max(0, facing) * sun.direct * 0.32
    ctx.fillStyle = dark ? '#081326' : '#582c22'
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.strokeStyle = dark ? '#102636' : '#694c36aa'
    ctx.lineWidth = unit
    ctx.stroke()
  }

  const lots = site ? drawLots(ctx, site, model, project, ratio, dark) : []
  const projected = routes.map((route) => route.map(([x, y, h]) => project(x, y, h)))
  const plants = foliage(screen, model, project, depth, hidden, side, sunRight, windRight, windNear, site)
  const spots: Spot[] = [
    ...lots,
    ...plants.models.map(({ prop, placed: { spot } }) => ({ x: spot.x / ratio, y: spot.y / ratio, r: spot.r / ratio, label: prop.label })),
  ]
  const paint = (seconds: number) => {
    water?.(screen, seconds)
    plants.paint(screen, seconds)
    air.paint(screen, seconds)
  }
  // Only moving scenes need a background and a transparent trail overlay.
  const background = !dragging && (water || plants.moving || air.moving) ? layer() : undefined
  if (background) {
    background.drawImage(canvas, 0, 0)
    ctx = layer()
  } else paint(0)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  const trail = new Path2D()
  for (const line of projected) {
    trail.moveTo(line[0].x, line[0].y)
    for (const p of line) trail.lineTo(p.x, p.y)
  }
  for (const [thickness, color] of [
    [12, '#33271869'],
    [9, '#fff7d6'],
    [5.4, dark ? '#ed8c32' : '#be4323'],
  ] as const) {
    ctx.globalAlpha = reports.length ? 0.32 : 1
    ctx.lineWidth = thickness * unit
    ctx.strokeStyle = color
    ctx.stroke(trail)
  }
  if (shared?.length) {
    path(ctx, shared.map((point) => project(...point)))
    ctx.strokeStyle = sharedRouteColor(dark)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
  const showReport = (index: number) => focusedReport === undefined || focusedReport === index
  reports.forEach(({ lines, color }, index) => {
    const section = new Path2D()
    for (const line of lines) {
      const start = project(...line[0])
      section.moveTo(start.x, start.y)
      for (const point of line) {
        const p = project(...point)
        section.lineTo(p.x, p.y)
      }
    }
    ctx.globalAlpha = showReport(index) ? 1 : 0.23
    ctx.lineWidth = 8 * unit
    ctx.strokeStyle = '#152b31'
    ctx.stroke(section)
    ctx.lineWidth = 5.5 * unit
    ctx.strokeStyle = color
    ctx.stroke(section)
  })
  ctx.globalAlpha = 1
  if (site) {
    // Map badges name each facility from any orbit and sit above the trail line.
    const badges: Badge[] = []
    const ground = (u: number, v: number) => project(u, v, model.height(u, v))
    for (const lot of site.lots) {
      const [u, v] = lot.center
      if (u < 0 || u > 1 || v < 0 || v > 1) continue
      const at = ground(u, v)
      badges.push({ ground: at, top: at, glyph: 'parking', label: lot.label })
    }
    for (const { prop, placed } of plants.models) {
      badges.push({ ground: ground(prop.u, prop.v), top: placed.top, glyph: glyphFor(prop), label: prop.label })
    }
    for (const prop of site.props) {
      if (prop.kind !== 'sign') continue
      const at = ground(prop.u, prop.v)
      const centre = ground(0.5, 0.5)
      badges.push({ ground: at, top: at, glyph: glyphFor(prop), label: prop.label,
        beyond: { x: at.x - centre.x, y: at.y - centre.y } })
    }
    spots.unshift(...drawBadges(ctx, badges.filter((badge) => badged(badge.glyph)), ratio, dark,
      plants.models.map(({ placed }) => placed.spot)))
  }
  reports.forEach(({ anchor, color }, index) => {
    const { x, y } = project(...anchor)
    ctx.save()
    ctx.globalAlpha = showReport(index) ? 1 : 0.4
    ctx.translate(x, y)
    ctx.scale(ratio, ratio)
    ctx.beginPath()
    ctx.arc(0, 0, 10, 0, Math.PI * 2)
    ctx.fillStyle = color
    ctx.fill()
    ctx.strokeStyle = '#152b31'
    ctx.lineWidth = 2
    ctx.stroke()
    ctx.fillStyle = '#152b31'
    ctx.font = '800 13px "Nunito Variable", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(String(index + 1), 0, 1)
    ctx.restore()
  })
  const animate = background
    ? (seconds: number) => {
        screen.clearRect(0, 0, canvas.width, canvas.height)
        screen.drawImage(background.canvas, 0, 0)
        paint(seconds)
        screen.drawImage(ctx.canvas, 0, 0)
      }
    : undefined
  const origin = landing ? project(...landing) : projected[0]?.[0]
  return { origin: origin && { x: origin.x / ratio, y: origin.y / ratio }, animate, spots }
}
