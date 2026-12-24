import type { AddProtocolAction, LayerSpecification, SourceSpecification } from 'maplibre-gl'
import type { PMTiles } from 'pmtiles'
import { zxyToTileId } from 'pmtiles'
import { rangedArchive } from './archive'
import { json } from './data'
import type { Box } from './model'

// The statewide topographic base built by tools/topo.py: elevation tiles that
// MapLibre shades and tints on the device, and contour lines. Archives hold
// consecutive tiles, so a tile's id says which one to read.

type Archives = { min: number; max: number; archives: [file: string, first: number, last: number][] }
export type TopoManifest = {
  version: number
  source: string
  dem: Archives
  contours: Archives
  /** Neighbouring land, which the map washes out. */
  outside: GeoJSON.MultiPolygon
}

export const topoPath = /^\/topo-v1\/[0-9a-f]{12}$/
export const topoManifest = (path: string) => json<TopoManifest>(path + '/topo.json')
const frame: Box = [-125.2, 31.9, -113.4, 43]

/** The archive that would hold a tile, or undefined outside every archive. */
export function archiveFor(archives: Archives['archives'], id: number) {
  let low = 0, high = archives.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    const [file, first, last] = archives[middle]
    if (id < first) high = middle - 1
    else if (id > last) low = middle + 1
    else return file
  }
}

/** Serves topo://dem/z/x/y and topo://contours/z/x/y from the archives under a path. */
export function topoProtocol(path: string): AddProtocolAction {
  const open = new Map<string, PMTiles>()
  let flat: Promise<ArrayBuffer> | undefined
  return async ({ url }, abort) => {
    const match = /^topo:\/\/(dem|contours)\/(\d+)\/(\d+)\/(\d+)$/.exec(url)
    if (!match) throw Error('Unknown map tile')
    const kind = match[1] as 'dem' | 'contours'
    const [z, x, y] = match.slice(2).map(Number)
    const file = archiveFor((await topoManifest(path))[kind].archives, zxyToTileId(z, x, y))
    let tile: { data: ArrayBuffer } | undefined
    if (file) {
      let archive = open.get(file)
      if (!archive) open.set(file, archive = rangedArchive(new URL(path + '/' + file, location.href).href))
      tile = await archive.getZxy(z, x, y, abort.signal)
    }
    if (tile) return { data: tile.data }
    if (kind === 'contours') return { data: new ArrayBuffer(0) }
    // Open sea and land far past the state line share one flat tile.
    flat ??= fetch(path + '/flat.webp').then((r) => {
      if (!r.ok) throw Error('Map tile unavailable')
      return r.arrayBuffer()
    }).catch((error) => { flat = undefined; throw error })
    return { data: (await flat).slice(0) }
  }
}

export const topoSources = (): Record<string, SourceSpecification> => ({
  dem: { type: 'raster-dem', tiles: ['topo://dem/{z}/{x}/{y}'], tileSize: 256, minzoom: 7, maxzoom: 12, encoding: 'terrarium', bounds: frame },
  contours: { type: 'vector', tiles: ['topo://contours/{z}/{x}/{y}'], minzoom: 10, maxzoom: 12, bounds: frame },
  outside: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
})

// Meters and colors: valley straw, foothill green, dry upland gold, then granite and snow.
const day: [number, string][] = [[0.3, '#e9e2bd'], [60, '#d3d6a4'], [200, '#b5c48b'], [380, '#a3b57c'], [560, '#c2b67f'],
  [780, '#e0c793'], [1400, '#d3b681'], [2100, '#c6ad86'], [2800, '#d8cab0'], [3400, '#ece6d8'], [4300, '#fdfbf4']]
const night: [number, string][] = [[0.3, '#22343f'], [60, '#223a3f'], [200, '#25433f'], [380, '#2b4a40'], [560, '#3a4c3e'],
  [780, '#46503f'], [1400, '#4d5144'], [2100, '#58584d'], [2800, '#6d6c62'], [3400, '#878780'], [4300, '#a9aaa4']]

export const reliefLayers = ['tint', 'shade']
/** Layers from the ground up. `base` goes under parks and water, `lines` over the shading. */
export function topoLayers(dark: boolean): { base: LayerSpecification[]; shade: LayerSpecification[] } {
  const tint = dark ? night : day
  // Sea level itself is clear, so open water shows whatever lies beneath.
  const clear = dark ? 'rgba(34, 52, 63, 0)' : 'rgba(233, 226, 189, 0)'
  return {
    base: [{
      id: 'tint', type: 'color-relief', source: 'dem', minzoom: 7,
      paint: { 'color-relief-color': ['interpolate', ['linear'], ['elevation'],
        -90, dark ? '#3b4238' : '#e3d3a4', -1, tint[0][1], -0.2, clear, 0.1, clear, ...tint.flat()] as never },
    }],
    shade: [{
      id: 'shade', type: 'hillshade', source: 'dem', minzoom: 7,
      paint: {
        'hillshade-exaggeration': ['interpolate', ['linear'], ['zoom'], 7, 0.4, 10, 0.6],
        'hillshade-shadow-color': dark ? '#060d15' : '#4d4a2c',
        'hillshade-highlight-color': dark ? '#7f938c' : '#fff6d6',
        'hillshade-accent-color': dark ? '#0b1722' : '#7a6a3c',
      },
    }, {
      id: 'contours', type: 'line', source: 'contours', 'source-layer': 'contours', minzoom: 10,
      layout: { 'line-join': 'round' },
      paint: {
        'line-color': dark ? '#c9b27c' : '#7b5a2e',
        'line-width': ['case', ['has', 'ft'], 0.9, 0.45],
        'line-opacity': ['interpolate', ['linear'], ['zoom'],
          10, ['case', ['has', 'ft'], 0.35, 0.18], 12, ['case', ['has', 'ft'], 0.5, 0.24], 13.5, ['case', ['has', 'ft'], 0.65, 0.42]],
      },
    }, {
      id: 'outside', type: 'fill', source: 'outside', minzoom: 7,
      paint: { 'fill-color': dark ? '#283846' : '#f4ead5', 'fill-opacity': 0.85, 'fill-antialias': false },
    }],
  }
}
