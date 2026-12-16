// Lookups the build writes beside a release (tools/release-index.ts): manifest
// entries bucketed by id, and one compact search index searched in the browser.
import { searchBucket } from './search-bucket'
import { distance, fold, type Box, type Hit, type Point } from './model'

export const manifestBuckets = 16
export const manifestBucket = (id: string) => searchBucket(id) % manifestBuckets

/** [id, name, area index, lon, lat, length in meters, species with records, extra search terms] */
export type CompactTrail = [string, string, number, number, number, number, number, string[]]
/** [id, name, group, thumbnail, 1° areas with records, extra search terms] */
export type CompactSpecies = [string, string, string, string, Box[], string[]]
export type CompactSearch = { areas: string[]; trails: CompactTrail[]; species: CompactSpecies[] }

/** A search entry with its folded terms ready to match. */
export type Entry = { hit: Hit; terms: string[] }

export function searchEntries(index: CompactSearch): Entry[] {
  const trails = index.trails.map(([id, name, area, lon, lat, length_m, records, extra]): Entry => {
    const hit: Hit = {
      id, name, kind: 'trail', area: index.areas[area] ?? '', anchor: [lon, lat], rich: false, count: records,
      group: '', areas: [], terms: [], length_m, records,
    }
    return { hit, terms: [fold(name), ...extra] }
  })
  const species = index.species.map(([id, name, group, thumbnail, areas, extra]): Entry => {
    const hit: Hit = {
      id, name, kind: 'species', area: '', anchor: [0, 0], rich: false, count: 0, group, areas, terms: [],
      ...(thumbnail ? { thumbnail } : {}),
    }
    return { hit, terms: [fold(name), ...extra] }
  })
  return [...trails, ...species]
}

/** 0 for an exact name, 1 for a name or word that starts with the query, 2 for a match inside a word. */
export function matchTier(terms: string[], q: string) {
  let tier = 3
  for (const term of terms) {
    if (term === q) return 0
    if (term.startsWith(q) || term.includes(' ' + q)) tier = 1
    else if (tier > 2 && term.includes(q)) tier = 2
  }
  return tier
}

/**
 * Lower is a better result: a hike of a mile or more first, then shorter
 * trails, then stubs under a quarter mile; a trail with no wildlife records
 * drops one step.
 */
export const stubMeters = 400
export const hikeMeters = 1609.344
export function trailQuality(hit: Pick<Hit, 'length_m' | 'records'>) {
  const length = hit.length_m === undefined || hit.length_m >= hikeMeters ? 0 : hit.length_m >= stubMeters ? 1 : 2
  return length + (hit.records === 0 ? 1 : 0)
}

const covers = (outer: Box, inner: Box) =>
  outer[0] <= inner[0] && outer[1] <= inner[1] && outer[2] >= inner[2] && outer[3] >= inner[3]
const touches = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]

/** 0 when a 1° area with records lies inside the map view, 1 when one overlaps it, 2 otherwise. */
export function speciesNearView(hit: Pick<Hit, 'areas'>, view: Box) {
  if (hit.areas.some((area) => covers(view, area))) return 0
  return hit.areas.some((area) => touches(view, area)) ? 1 : 2
}

/**
 * The best trail and species matches for a folded query. Trails: exact names
 * first; then, among name and area matches, longer hikes before short trails, names
 * before areas, and nearer the map center first; matches inside a word last.
 * An area match (the query names the trail's protected area) lets "Lands End"
 * find the long hikes there, not only the short spurs named after it. Species
 * sort by match, then whether they are reported in view. Species come first
 * when one is named exactly, so "bobcat" leads with the animal.
 */
export function rankSearch(entries: Entry[], q: string, view: Box, origin: Point, limit = 5) {
  type Match = { hit: Hit; key: number[] }
  const trails: Match[] = [], species: Match[] = []
  for (const { hit, terms } of entries) {
    let tier = matchTier(terms, q)
    if (hit.kind === 'species') {
      if (tier < 3) species.push({ hit, key: [tier, speciesNearView(hit, view)] })
      continue
    }
    if (tier > 1 && q.length >= 4 && hit.area && matchTier([fold(hit.area)], q) <= 1) tier = 1.5
    if (tier === 3) continue
    trails.push({ hit, key: [tier === 0 ? 0 : tier < 2 ? 1 : 2, trailQuality(hit), tier, distance(origin, [[hit.anchor]])] })
  }
  const order = (a: Match, b: Match) => {
    for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i]
    return a.hit.name.localeCompare(b.hit.name) || a.hit.id.localeCompare(b.hit.id)
  }
  const top = (matches: Match[]) => {
    const seen = new Set<string>()
    return matches.sort(order).filter(({ hit }) => !seen.has(hit.id) && !!seen.add(hit.id)).slice(0, limit).map((m) => m.hit)
  }
  return species.some((m) => m.key[0] === 0) ? [...top(species), ...top(trails)] : [...top(trails), ...top(species)]
}

/** Section and segment names ("ADT - Seg 8", "Crosstown Trail - Section 4") are pieces of longer routes, not hikes. */
const pieceName = /\b(?:seg|segment|section|stage)\b/i
/**
 * Names a featured card or list can lead with: not a piece of a longer route,
 * not a road or a signed route ("Pole Road", "HikANation Historical Route"),
 * and starting with a letter rather than a route number ("1.38 route").
 */
export const hikeName = (name: string) => /^\p{L}/u.test(name) && !pieceName.test(name) && !/\b(?:road|route|rd)\b/i.test(name)

/**
 * Recommended trails whose anchor lies in a map box. Named day hikes of 1 to
 * 12 miles with wildlife records come first, as on the featured list; then
 * other trails with records, such as long routes; then stubs and trails with
 * none. Within each, the most species reported first. Long routes would
 * otherwise lead every box, since they collect the most reports.
 */
export function rankArea(entries: Entry[], [west, south, east, north]: Box, limit = 20) {
  const tier = (hit: Hit) => {
    const meters = hit.length_m ?? 0
    if (!hit.records || trailQuality(hit) > 1) return 2
    return hikeName(hit.name) && meters >= hikeMeters && meters <= 12 * hikeMeters ? 0 : 1
  }
  const seen = new Set<string>()
  return entries
    .map(({ hit }) => hit)
    .filter(({ kind, anchor }) => {
      if (kind !== 'trail' || !anchor) return false
      const [x, y] = anchor
      return x >= west && x <= east && y >= south && y <= north
    })
    .map((hit) => ({ hit, tier: tier(hit) }))
    .sort((a, b) => a.tier - b.tier || (b.hit.records ?? 0) - (a.hit.records ?? 0)
      || (b.hit.length_m ?? 0) - (a.hit.length_m ?? 0) || a.hit.name.localeCompare(b.hit.name) || a.hit.id.localeCompare(b.hit.id))
    .map(({ hit }) => hit)
    .filter(({ id }) => !seen.has(id) && !!seen.add(id))
    .slice(0, limit)
}
