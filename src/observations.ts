import type { Grid } from './terrain'
import type { Box } from './model'
import keys from './environment-keys.json'

export type Flora = { type: Int16Array; cover: Int16Array; height: Int16Array }
export type Satellite = { date: string; green?: Float32Array; snow?: Float32Array }

const cells = 128 * 128
export function packedFlora(data?: string): Flora | undefined {
  if (!data || data.length !== cells * 8) return
  try {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
    if (bytes.length !== cells * 6) return
    const a = new Int16Array(bytes.buffer)
    return {
      type: a.subarray(0, cells),
      cover: a.subarray(cells, 2 * cells),
      height: a.subarray(2 * cells),
    }
  } catch {
    return
  }
}

async function raster<T>(url: string, signal: AbortSignal, decode: (response: Response) => Promise<T>) {
  let cache: Cache | undefined
  try {
    cache = await window.caches?.open('trailcritters-environment-v1')
  } catch {
    // Private browsing can deny access to CacheStorage.
  }
  const hit = await cache?.match(url).catch(() => undefined)
  if (hit) return decode(hit)
  if (!navigator.onLine) throw Error('Offline')
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
    credentials: 'same-origin',
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok) throw Error('Unavailable raster')
  const copy = cache && response.clone()
  const result = await decode(response)
  if (cache && copy) {
    await cache
      .put(url, copy)
      .then(async () => {
        const entries = await cache.keys()
        for (const key of entries.slice(0, -112)) await cache.delete(key)
      })
      .catch(() => {})
  }
  return result
}

export async function landfire([west, south, east, north]: Box, signal: AbortSignal): Promise<Flora> {
  // Exports use the same NW-first orientation as the DEM. Each half-degree
  // tile contains three signed 512-square planes, sampled at 1/1024 degree.
  const groups = new Map<string, number[]>()
  for (let i = 0; i < cells; i++) {
    const lng = west + ((east - west) * ((i % 128) + 0.5)) / 128
    const lat = north - ((north - south) * (Math.floor(i / 128) + 0.5)) / 128
    const tx = Math.floor(lng * 2),
      ty = Math.floor(lat * 2)
    const col = Math.min(511, Math.floor((lng * 2 - tx) * 512))
    const row = Math.min(511, Math.floor((ty + 1 - lat * 2) * 512))
    const tile = tx + '_' + ty
    if (!groups.has(tile)) groups.set(tile, [])
    groups.get(tile)!.push(i, row * 512 + col)
  }
  const bands = Array.from({ length: 3 }, () => new Int16Array(cells).fill(-9999))
  await Promise.allSettled(
    Array.from(groups, async ([tile, indices]) => {
      const data = await raster('/vegetation/lf2025/' + tile + '.bin', signal, async (r) => {
        if (!r.body) throw Error('Missing vegetation')
        const raw = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
        if (raw.byteLength !== 512 * 512 * 6) throw Error('Invalid vegetation tile')
        return new Int16Array(raw)
      })
      for (let j = 0; j < indices.length; j += 2)
        for (let band = 0; band < 3; band++)
          bands[band][indices[j]] = data[band * 512 * 512 + indices[j + 1]]
    }),
  )
  if (!bands[0].some((v) => v > 0)) throw Error('Outside mapped vegetation')
  return { type: bands[0], cover: bands[1], height: bands[2] }
}

export function satelliteDate(now: number) {
  return new Date(now - 86400000).toISOString().slice(0, 10)
}

async function pixels(response: Response) {
  const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none' })
  try {
    if (bitmap.width !== 256 || bitmap.height !== 256) throw Error('Invalid satellite tile')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 256
    const ctx = canvas.getContext('2d')!
    ctx.drawImage(bitmap, 0, 0)
    return ctx.getImageData(0, 0, 256, 256).data
  } finally {
    bitmap.close()
  }
}

// Sample the raster at each mesh vertex, including trails crossing tile seams.
// Missing, water and cloud pixels stay NaN. NDSI is an index, not snow depth.
export async function satellite(
  { bounds: [w, s, e, n], size }: Grid,
  date: string,
  signal: AbortSignal,
): Promise<Satellite> {
  const tiles = new Map<string, number[]>()
  for (let i = 0; i < size * size; i++) {
    const lon = w + ((e - w) * (i % size)) / (size - 1)
    const lat = n - ((n - s) * Math.floor(i / size)) / (size - 1)
    const x = Math.floor(((lon + 180) / 360) * 65536)
    const y = Math.floor((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) * 32768)
    const key = (y >> 8) + '/' + (x >> 8)
    if (!tiles.has(key)) tiles.set(key, [])
    tiles.get(key)!.push(i, ((y & 255) * 256 + (x & 255)) * 4)
  }
  if (tiles.size > 9) return { date }
  async function layer(name: string, legend: Record<number, number>) {
    const values = new Float32Array(size * size).fill(NaN)
    await Promise.allSettled(
      Array.from(tiles, async ([key, indices]) => {
        const url =
          'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_NOAA20_' +
          name +
          '/default/' +
          date +
          '/GoogleMapsCompatible_Level8/8/' +
          key +
          '.png'
        const data = await raster(url, signal, pixels)
        for (let j = 0; j < indices.length; j += 2) {
          const p = indices[j + 1]
          if (data[p + 3] === 255)
            values[indices[j]] = legend[data[p] * 65536 + data[p + 1] * 256 + data[p + 2]]
        }
      }),
    )
    return values.some(Number.isFinite) ? values : undefined
  }
  const [green, snow] = await Promise.all([
    layer('NDVI_8Day', keys.ndvi),
    layer('NDSI_Snow_Cover', keys.snow),
  ])
  return { date, green, snow }
}
