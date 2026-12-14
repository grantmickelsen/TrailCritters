import { fold } from './model'

export const milesInMeters = 1609.344
export const placeSearchPath = '/place-trails-v1/'

export type NearbyTrail = { id: string; name: string; area: string }
export type PlaceIndex = {
  trails: NearbyTrail[]
  places: Record<string, [label: string, trails: [index: number, tenthsOfAMile: number][]][]>
}
export type NearbyGroup = { label: string; trails: (NearbyTrail & { miles: number })[] }

export function placeQuery(query: string) {
  const input = query.trim().replace(/^near\s+/i, '')
  const zip = /^(?:zip(?:\s+code)?\s+)?(\d{5})(?:-\d{4})?$/i.exec(input)
  if (zip) return zip[1]
  const city = fold(input.replace(/,\s*(?:ca|california)\.?$|\s+(?:ca|california)$/i, ''))
  return city.length >= 3 && !/\p{N}/u.test(city) ? city : ''
}

export function nearbyGroups(index: PlaceIndex, query: string): NearbyGroup[] {
  if (!Object.hasOwn(index.places, query)) return []
  return index.places[query].map(([label, trails]) => ({
    label,
    trails: trails.map(([row, tenths]) => ({ ...index.trails[row], miles: tenths / 10 })),
  }))
}
