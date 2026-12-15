import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import censusPlaces from './california-places.json'
import overturePlaces from './overture-places.json'
import { distance, fold } from '../src/model'
import type { Hit, Point } from '../src/model'
import { milesInMeters } from '../src/place-search'
import type { NearbyTrail, PlaceIndex } from '../src/place-search'

type Trail = NearbyTrail & { anchor: Point }
const maxMiles = 25
const cell = (x: number, y: number) => `${x},${y}`
type Place = [name: string, lng: number, lat: number, reference?: string]
// Overture localities add gateway towns, such as Tuolumne Meadows, that the Census list lacks.
export const californiaPlaces = [...censusPlaces, ...overturePlaces] as Place[]
export const placeKeys = gzipSync(JSON.stringify([...new Set(californiaPlaces.map(([name]) => fold(name)))]))
export const zipCenters = gzipSync(JSON.stringify(Object.fromEntries(
  (censusPlaces as Place[])
    .filter(([name]) => /^\d{5}$/.test(name))
    .map(([zip, lng, lat]) => [zip, [lng, lat]]),
)))

/** `fragments` maps duplicate trail pieces to the trail they belong to, which is listed instead. */
export function buildPlaceIndex(release: string, dataDir: string, fragments: Record<string, string> = {}) {
  const source = join(dataDir, release)
  const { manifest } = JSON.parse(readFileSync(join(source, 'meta.json'), 'utf8'))
  const { search } = JSON.parse(readFileSync(join(source, manifest), 'utf8'))
  const cells = new Map<string, Trail[]>()
  for (const { path } of search) {
    const rows: Hit[] = JSON.parse(readFileSync(join(source, path), 'utf8'))
    for (const { id, kind, name, area, anchor } of rows) {
      if (kind !== 'trail' || fragments[id]) continue
      const key = cell(Math.floor(anchor[0]), Math.floor(anchor[1]))
      const bucket = cells.get(key) ?? []
      if (!cells.has(key)) cells.set(key, bucket)
      bucket.push({ id, name, area, anchor })
    }
  }

  const trails: NearbyTrail[] = []
  const trailIndex = new Map<string, number>()
  const places: PlaceIndex['places'] = Object.create(null)
  for (const [name, lng, lat, reference] of californiaPlaces) {
    const origin: Point = [lng, lat]
    // In California, 25 miles fits inside this box at every latitude in the index.
    const margin = 0.6
    const candidates: { trail: Trail; meters: number }[] = []
    for (let x = Math.floor(lng - margin); x <= lng + margin; x++) {
      for (let y = Math.floor(lat - margin); y <= lat + margin; y++) {
        for (const trail of cells.get(cell(x, y)) ?? []) {
          if (Math.abs(lng - trail.anchor[0]) > margin || Math.abs(lat - trail.anchor[1]) > margin) continue
          const meters = distance(origin, [[trail.anchor]])
          if (meters <= maxMiles * milesInMeters) candidates.push({ trail, meters })
        }
      }
    }
    candidates.sort((a, b) => a.meters - b.meters || a.trail.id.localeCompare(b.trail.id))
    const nearest: [number, number][] = []
    const seen = new Set<string>()
    for (const { trail: { id, name, area }, meters } of candidates) {
      const key = `${fold(name)}\n${area}`
      if (seen.has(key)) continue
      seen.add(key)
      let index = trailIndex.get(id)
      if (index === undefined) {
        index = trails.length
        trails.push({ id, name, area })
        trailIndex.set(id, index)
      }
      nearest.push([index, Math.round(meters / milesInMeters * 10)])
      if (nearest.length === 5) break
    }
    const label = /^\d{5}$/.test(name) ? `ZIP ${name}` : reference ? `${name} (near ${reference})` : name
    const groups = places[fold(name)] ??= []
    groups.push([label, nearest])
  }
  return gzipSync(JSON.stringify({ places, trails } satisfies PlaceIndex))
}
