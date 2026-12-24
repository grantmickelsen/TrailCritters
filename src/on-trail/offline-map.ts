import { get, writable } from 'svelte/store'
import type { Guide, Meta, Point } from '../model'
import { sectionAreas } from '../data'
import { readTerrain, type Grid } from '../terrain-data'
import { readNetwork, type Network } from './cues'
import { allPacks, getPack, removePack, savePack, type Pack } from './hike-store'
import { metersPerDegree } from './route'

// The basemap for On Trail mode, read from a saved copy first. Saved files
// are keyed without OpenFreeMap's dated release, so a map saved last month
// still answers for a tile of this month's map.

const host = 'https://tiles.openfreemap.org'
const cacheName = 'trailcritters-trail-maps-v1'
export const mapScheme = 'trailmap'
const detail = 14
const lowest = 9
const maxTiles = 400
const font = 'Noto Sans Regular'
// Latin letters, and the triangle that marks peaks.
const glyphs = ['0-255', '256-511', '9472-9727'].map((range) => `font/${font}/${range}`)
const keyUrl = (key: string) => new URL('/saved-map/' + encodeURI(key), location.origin).href

let template: Promise<string> | undefined
async function tileTemplate() {
  template ??= fetch(host + '/planet').then(async (response) => {
    if (!response.ok) throw Error('Map unavailable')
    const url = (await response.json()).tiles?.[0]
    if (typeof url !== 'string' || !url.startsWith(host + '/')) throw Error('Map unavailable')
    return url
  })
  template.catch(() => { template = undefined })
  return template
}
async function download(key: string, signal?: AbortSignal) {
  const [kind, ...rest] = key.split('/')
  const url = kind === 'font' ? `${host}/fonts/${encodeURIComponent(rest[0])}/${rest[1]}.pbf`
    : (await tileTemplate()).replace('{z}', rest[0]).replace('{x}', rest[1]).replace('{y}', rest[2])
  const response = await fetch(url, { signal })
  if (!response.ok) throw Error('Map unavailable')
  return response.arrayBuffer()
}
const openCache = async () => ('caches' in window ? caches.open(cacheName) : undefined)

/** MapLibre protocol: a saved file, or a fresh one, or an empty tile when there is no connection. */
export async function mapProtocol({ url }: { url: string }, { signal }: AbortController) {
  const key = decodeURI(url.slice(mapScheme.length + 3))
  const saved = await (await openCache().catch(() => undefined))?.match(keyUrl(key))
  if (saved) return { data: await saved.arrayBuffer() }
  try {
    return { data: await download(key, signal) }
  } catch (error) {
    if (signal.aborted) throw error
    return { data: new ArrayBuffer(0) }
  }
}

function tileAt([lng, lat]: Point, z: number) {
  const n = 2 ** z, r = (lat * Math.PI) / 180
  return [Math.floor(((lng + 180) / 360) * n), Math.floor(((1 - Math.asinh(Math.tan(r)) / Math.PI) / 2) * n)]
}
/** Tiles within half a kilometer of the trail, so a wrong turn is still on the map. */
export function trailTiles(lines: Point[][], limit = maxTiles) {
  const margin = 500
  const near = (z: number) => {
    const tiles = new Set<string>()
    for (const line of lines) for (let i = 0; i < line.length; i++) {
      const a = line[Math.max(0, i - 1)], b = line[i], [mx, my] = metersPerDegree(b[1])
      const steps = Math.max(1, Math.ceil(Math.hypot((b[0] - a[0]) * mx, (b[1] - a[1]) * my) / margin))
      for (let k = 1; k <= steps; k++) for (const dx of [-1, 0, 1]) for (const dy of [-1, 0, 1]) {
        const [x, y] = tileAt([a[0] + ((b[0] - a[0]) * k) / steps + (dx * margin) / mx,
          a[1] + ((b[1] - a[1]) * k) / steps + (dy * margin) / my], z)
        tiles.add(`${z}/${x}/${y}`)
      }
    }
    return tiles
  }
  const tiles: string[] = []
  let zoom = 0
  for (let z = lowest; z <= detail; z++) {
    const more = near(z)
    if (tiles.length + more.size > limit) break
    tiles.push(...more)
    zoom = z
  }
  return { tiles, zoom }
}

export type PackRequest = {
  meta: Meta
  guide: Guide
  /** The terrain grids the walk can use: the trail's, and its hike's when it has route options. */
  terrainIds: string[]
  /** Include the OpenFreeMap basemap. Off when third-party content is turned off. */
  basemap: boolean
  progress?: (done: number, total: number) => void
  signal?: AbortSignal
}
/** Downloads a trail for use with no connection. The map is optional; the guide is not. */
export async function downloadPack({ meta, guide, terrainIds, basemap, progress, signal }: PackRequest): Promise<Pack> {
  const never = new AbortController().signal
  const terrain: Record<string, Grid> = {}
  await Promise.all(terrainIds.map(async (id) => {
    const grid = await readTerrain({ id, version: guide.trail.version }, signal ?? never).catch(() => undefined)
    if (grid) terrain[id] = grid
  }))
  const areas = await sectionAreas(meta, guide).catch(() => [])
  let bytes = JSON.stringify({ guide, terrain, areas }).length
  const pack: Pack = { id: guide.trail.id, savedAt: Date.now(), bytes, guide, terrain, areas, files: [], zoom: 0 }
  const cache = basemap ? await openCache().catch(() => undefined) : undefined
  if (cache) {
    const { tiles, zoom } = trailTiles(guide.trail.lines)
    const keys = [...tiles.map((tile) => 'tile/' + tile), ...glyphs]
    const network: Network = { ways: [], names: [] }
    let next = 0, done = 0, missed = false
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next < keys.length && !missed) {
        const key = keys[next++]
        try {
          signal?.throwIfAborted()
          const saved = await cache.match(keyUrl(key))
          const data = saved ? await saved.arrayBuffer() : await download(key, signal)
          if (!saved) await cache.put(keyUrl(key), new Response(data.slice(0)))
          const [kind, z, x, y] = key.split('/')
          if (kind === 'tile' && Number(z) === detail) {
            const tile = readNetwork(data, Number(x), Number(y), detail)
            // One push per item: a city tile has more ways than an argument list can hold.
            for (const way of tile.ways) network.ways.push(way)
            for (const name of tile.names) network.names.push(name)
          }
          bytes += data.byteLength
          pack.files.push(key)
          progress?.(++done, keys.length)
        } catch {
          missed = true
        }
      }
    }))
    signal?.throwIfAborted()
    // A map with holes would look like empty country, so it counts only when complete.
    if (!missed) {
      pack.zoom = zoom
      if (zoom === detail) pack.network = network
    }
  }
  pack.bytes = bytes
  await savePack(pack)
  void navigator.storage?.persist?.().catch(() => false)
  return pack
}

/** Downloads under way, by trail. They outlast the screen that asked. */
export type Saving = { progress: number; control: AbortController; done: Promise<Pack> }
export const saving = writable<Record<string, Saving>>({})
type SaveRequest = Omit<PackRequest, 'progress' | 'signal'>
/** Downloads a trail, or joins the download of it already under way. */
export function saveTrail(request: SaveRequest): Promise<Pack> {
  const { id } = request.guide.trail
  const current = get(saving)[id]
  if (current) return current.done
  const control = new AbortController()
  const job: Saving = {
    progress: 0, control,
    done: downloadPack({
      ...request, signal: control.signal,
      progress: (done, total) => {
        job.progress = done / total
        saving.update((jobs) => jobs)
      },
    }).finally(() => saving.update(({ [id]: _, ...others }) => others)),
  }
  saving.update((jobs) => ({ ...jobs, [id]: job }))
  return job.done
}
/** The saved copy if it is current and has its map, or else a fresh download. Offline, whatever there is. */
export async function ensurePack(request: SaveRequest, offline = false): Promise<Pack> {
  const saved = await getPack(request.guide.trail.id).catch(() => undefined)
  if (saved && (offline || (saved.guide.trail.version === request.guide.trail.version && (saved.zoom || !request.basemap)))) return saved
  if (offline) throw Error('Not saved')
  return saveTrail(request)
}

/** Deletes a downloaded trail and the map files no other downloaded trail uses. */
export async function deletePack(pack: Pack) {
  await removePack(pack.id)
  const kept = new Set((await allPacks()).flatMap((other) => other.files))
  const cache = await openCache().catch(() => undefined)
  if (cache) await Promise.all(pack.files.filter((key) => !kept.has(key)).map((key) => cache.delete(keyUrl(key))))
}
