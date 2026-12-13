import { grid } from './model'
import type { Point, Reading } from './model'
const pending = new Map<string, { controller: AbortController; request: Promise<Reading | undefined> }>()
const retry = new Map<string, number>()
const hour = 3600000

export function parse(data: any, now: number): Reading {
  const {
    temperature_2m: T,
    wind_speed_10m: W,
    cloud_cover: C,
    precipitation: rain,
    time,
  } = data.current
  if (
    ![T, W, C, rain, time].every(Number.isFinite) ||
    W < 0 ||
    C < 0 ||
    C > 100 ||
    rain < 0 ||
    Math.abs(now - time * 1000) > hour
  )
    throw Error('Invalid conditions')
  const times = new Map<number, number>(
    data.hourly.time.map((t: number, i: number) => [t * 1000, data.hourly.precipitation[i]]),
  )
  // Precipitation is reported for the preceding hour ending at the timestamp.
  const end = Math.floor(now / hour) * hour
  const amounts = Array.from({ length: 168 }, (_, i) => times.get(end - i * hour)!)
  if (!amounts.every((x) => Number.isFinite(x) && x >= 0)) throw Error('Missing rain history')
  const total = (n: number) => amounts.slice(0, n).reduce((a, b) => a + b, 0)
  const valid = (v: unknown, max: number, min = 0) =>
    typeof v === 'number' && v >= min && v <= max ? v : undefined
  const c = data.current
  return {
    observed: time * 1000,
    direction: valid(c.wind_direction_10m, 360),
    gust: valid(c.wind_gusts_10m, 500),
    snowDepth: valid(c.snow_depth, 50),
    snowfall: valid(c.snowfall, 200),
    soil: valid(c.soil_moisture_0_to_1cm, 1),
    elevation: valid(data.elevation, 9000, -500),
    T,
    W,
    C,
    rain,
    hour: amounts[0],
    r48: total(48),
    r168: total(168),
    at: now,
  }
}
export function cancelForecasts() {
  for (const { controller } of pending.values()) controller.abort()
  pending.clear()
}

export async function forecast(anchor: Point) {
  const key = grid(anchor)
  if ((retry.get(key) ?? 0) > Date.now() || !navigator.onLine) return
  if (!pending.has(key)) {
    const [latitude, longitude] = key.split(',')
    const params = new URLSearchParams({
      latitude,
      longitude,
      timezone: 'UTC',
      timeformat: 'unixtime',
      temperature_unit: 'celsius',
      wind_speed_unit: 'kmh',
      current:
        'temperature_2m,cloud_cover,wind_speed_10m,precipitation,wind_direction_10m,wind_gusts_10m,snow_depth,snowfall,soil_moisture_0_to_1cm',
      hourly: 'precipitation',
      past_days: '7',
      forecast_days: '1',
    })
    const controller = new AbortController()
    // The guide renders immediately. Let slow model queries finish in the background.
    const timeout = new AbortController()
    const timer = setTimeout(() => timeout.abort(), 20000)
    const request = fetch('https://api.open-meteo.com/v1/forecast?' + params, {
      signal: AbortSignal.any([controller.signal, timeout.signal]),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
      .then(async (r) => {
        if (controller.signal.aborted) return
        if (!r.ok) {
          const h = r.headers.get('retry-after') || '0'
          retry.set(key, Number.isFinite(+h) ? Date.now() + Number(h) * 1000 : Date.parse(h) || 0)
          throw Error('Unavailable')
        }
        return parse(await r.json(), Date.now())
      })
      .catch(() => {
        if (!controller.signal.aborted)
          retry.set(key, Math.max(retry.get(key) ?? 0, Date.now() + 300000))
        return undefined
      })
      .finally(() => {
        clearTimeout(timer)
        if (pending.get(key)?.controller === controller) pending.delete(key)
      })
    pending.set(key, { controller, request })
  }
  return pending.get(key)?.request
}
