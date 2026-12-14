import type { Surface } from './terrain'

type XY = { x: number; y: number }
type Project = (u: number, v: number, h: number) => XY

// Filled by the terrain rasterizer, so ripples stop at shorelines and a
// winding river disappears behind foreground ridges just like the ground.
export function waterBuffers(model: Surface, pixels: number) {
  return {
    waterAt: model.waterAt,
    lake: model.cover.includes(80) ? new Uint8Array(pixels) : undefined,
    windProjection:
      model.cover.includes(80) && model.environment.wind.peak > 0 ? new Int16Array(pixels) : undefined,
    wind: model.environment.wind,
    elevation: model.channels.length ? new Float32Array(pixels) : undefined,
  }
}

export function waterLayer(
  ctx: CanvasRenderingContext2D,
  model: Surface,
  project: Project,
  { lake, elevation, windProjection }: ReturnType<typeof waterBuffers>,
  side: number,
  unit: number,
  sunX: number,
  right: number,
  near: number,
  ground: number,
) {
  const { width, height } = ctx.canvas
  const { sun, dark } = model
  const { wind } = model.environment
  // Wave crests span the wind direction, foreshortened by the camera tilt.
  const angle = Math.atan2(-right * (near < 0 ? -1 : 1) * ground, Math.abs(near)) * wind.peak
  const axisX = Math.cos(angle),
    axisY = Math.sin(angle)
  const currents = [new Path2D(), new Path2D()]
  let flowing = false
  if (elevation) {
    for (const { points, river } of model.channels) {
      const path = currents[Number(river)]
      let visible = false
      for (let i = 1; i < points.length; i++) {
        const [a, b] = points[i - 1],
          [x, y] = points[i]
        const steps = Math.ceil(((Math.hypot(x - a, y - b) / 4096) * side) / (2 * unit))
        for (let j = i === 1 ? 0 : 1; j <= steps; j++) {
          const u = (a + ((x - a) * j) / steps) / 4096,
            v = (b + ((y - b) * j) / steps) / 4096
          const h = model.height(u, v)
          const p = project(u, v, h)
          const px = Math.round(p.x),
            py = Math.round(p.y)
          if (px < 0 || px >= width || py < 0 || py >= height || elevation[py * width + px] > h + 2 / side) {
            visible = false
            continue
          }
          if (visible) {
            path.lineTo(p.x, p.y)
            flowing = true
          } else path.moveTo(p.x, p.y)
          visible = true
        }
      }
    }
  }

  const glints: (XY & {
    half: number
    strength: number
    phase: number
    speed: number
    along: number
  })[] = []
  let seed = 365
  const random = () => (seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296
  if (lake) {
    // One jittered highlight per patch, with a brighter band facing the sun.
    const gap = Math.max(5, unit * (8 - wind.peak * 2.2))
    for (let row = 0; row < height; row += gap * 0.65) {
      for (let col = 0; col < width; col += gap * 1.5) {
        const x = Math.floor(col + random() * gap * 1.5)
        const y = Math.floor(row + random() * gap * 0.65)
        const i = y * width + x
        if (!lake[i]) continue
        let half = Math.ceil((1.5 + random() * 4.5) * unit)
        while (half) {
          const offset = Math.round(axisX * half) + width * Math.round(axisY * half)
          if (lake[i - offset] && lake[i + offset]) break
          half--
        }
        if (!half) continue
        const reflection = Math.exp(-(((x - sunX) / (side * 0.24)) ** 2))
        const strength = 0.34 + ((lake[i] - 1) / 254) * (0.34 + 0.32 * reflection)
        const along = (windProjection?.[i] ?? 0) / 32000
        glints.push({
          x: x * axisX + y * axisY,
          y: y * axisX - x * axisY,
          half,
          strength,
          along,
          phase: random() * 6.28,
          speed: 1.6 + random() * 2,
        })
      }
    }
  }

  if (!flowing && !glints.length) return
  ctx.save()
  ctx.lineJoin = ctx.lineCap = 'round'
  const day = sun.daylight
  for (const [i, path] of currents.entries()) {
    ctx.lineWidth = unit * (i ? 5.4 : 2.35)
    ctx.strokeStyle = dark ? '#102e48' : '#28667c'
    ctx.stroke(path)
    ctx.lineWidth = unit * (i ? 4 : 1.55)
    ctx.strokeStyle = dark ? '#388ca6' : '#54bed0'
    ctx.globalAlpha = 0.55 + day * 0.45
    ctx.stroke(path)
    ctx.globalAlpha = 1
  }
  ctx.restore()
  return (target: CanvasRenderingContext2D, seconds: number) => {
    target.save()
    target.fillStyle = sun.up > 0 && sun.up < 0.28 ? '#fff0b1' : '#e4ffff'
    target.save()
    target.rotate(angle)
    for (const { x, y, half, phase, speed, strength, along } of glints) {
      const force = wind.strength(seconds, along)
      const swell = Math.cos(140 * along - seconds * (3 + wind.sustained * 12 + wind.peak * 5))
      const pulse = (1 + (1 - force) * Math.cos(phase + seconds * speed) + force * swell) / 2
      target.globalAlpha = strength * (0.1 + 0.9 * pulse ** 3) * (0.78 + 0.22 * force)
      const radius = half * (0.4 + 0.6 * pulse)
      target.fillRect(x - radius, y, radius * 2, unit * (1.05 + force * 1.45))
      if (pulse > 0.92 && strength > 0.6) target.fillRect(x - unit * 0.5, y - 1.5 * unit, unit, 4 * unit)
    }
    target.restore()
    target.lineCap = 'round'
    target.strokeStyle = '#e0ffff'
    target.globalAlpha = 0.39 + 0.42 * day + 0.18 * wind.strength(seconds, 0)
    for (const [i, path] of currents.entries()) {
      target.lineWidth = unit * (i ? 1.6 : 0.9)
      target.setLineDash((i ? [5, 9, 1.5, 13] : [2.5, 14]).map((n) => n * unit))
      target.lineDashOffset = -seconds * unit * (i ? 19 : 12)
      target.stroke(path)
    }
    target.restore()
  }
}
