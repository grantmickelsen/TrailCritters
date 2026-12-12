import type { Surface } from './terrain'

// A small alpha mask keeps drifting cloud shade on the surface of the cutout.
// Only this low-resolution layer moves. The relief and its contours stay cached.
export function atmosphere(
  canvas: HTMLCanvasElement,
  model: Surface,
  right: number,
  near: number,
  unit: number,
) {
  const { wind, cloud, rain, snowing } = model.environment
  const { width, height } = canvas
  const shade = cloud * (1 - cloud) * model.sun.daylight
  const mask = document.createElement('canvas')
  const layer = document.createElement('canvas')
  const w = (mask.width = layer.width = Math.ceil(width / 5))
  const h = (mask.height = layer.height = Math.ceil(height / 5))
  const ctx = layer.getContext('2d')!
  if (shade > 0.012) mask.getContext('2d')!.drawImage(canvas, 0, 0, w, h)
  const wrap = (x: number) => x - Math.floor(x)
  const drops = Math.round(Math.min(250, Math.sqrt(rain + snowing) * 130) * Math.min(1, width / 1100))
  return {
    moving: drops > 0 || (shade > 0.012 && wind.peak > 0),
    paint: (target: CanvasRenderingContext2D, t: number) => {
      const strength = wind.strength(t, 0)
      if (shade > 0.012) {
        ctx.clearRect(0, 0, w, h)
        ctx.globalCompositeOperation = 'source-over'
        const drift = t * (wind.sustained * 0.08 + wind.peak * 0.017)
        for (let i = 0; i < 9; i++) {
          const x = (wrap(0.37 + i * 0.618 + right * drift) - 0.5) * w * 1.6 + w * 0.5
          const y = (wrap(0.63 + i * 0.373 + near * drift) - 0.5) * h * 1.6 + h * 0.5
          const radius = Math.min(w, h) * (0.19 + (i % 3) * 0.068)
          const shadow = ctx.createRadialGradient(x, y, 0, x, y, radius)
          shadow.addColorStop(0, 'rgba(20,43,65,' + shade * 1.35 + ')')
          shadow.addColorStop(1, 'rgba(20,43,65,0)')
          ctx.fillStyle = shadow
          ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2)
        }
        ctx.globalCompositeOperation = 'destination-in'
        ctx.drawImage(mask, 0, 0)
        target.drawImage(layer, 0, 0, width, height)
      }
      if (!drops) return
      target.save()
      target.lineCap = 'round'
      target.fillStyle = '#fbffff'
      target.strokeStyle = model.dark ? '#bfe2f3' : '#5c94ae'
      target.lineWidth = unit * 1.1
      target.beginPath()
      for (let i = 0; i < drops; i++) {
        const flake = i < (drops * snowing) / (rain + snowing)
        const speed = (flake ? 0.12 : 0.76) * (0.78 + wrap(i * 0.813) * 0.42)
        const fall = wrap(i * 0.382 + t * speed)
        const x =
          width *
          (0.035 +
            0.93 *
              wrap(
                i * 0.723 +
                  t * right * wind.sustained * 0.22 +
                  (flake ? 0.012 * Math.sin(t * 2 + i) : 0),
              ))
        const y = height * fall
        target.globalAlpha = 0.67 * Math.min(1, fall * 8, (1 - fall) * 8)
        if (flake) {
          const r = unit * (1 + wrap(i * 0.57))
          target.fillRect(x - r, y - r, 2 * r, 2 * r)
        } else {
          target.moveTo(x, y)
          target.lineTo(x + unit * right * strength * 15, y + unit * (9 + near * strength * 4))
        }
      }
      target.globalAlpha = 0.57
      target.stroke()
      target.restore()
    },
  }
}
