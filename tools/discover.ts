// Day hikes for the home map, each with the animals it is known for. See src/discover.ts.
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chooseCritter } from '../src/critter'
import { cellOf, discoverPath, packMonths, seasonOf, animalGroups, signature, type DiscoverIndex, type HikeRow, type SpeciesRow } from '../src/discover'
import type { Species, Trail } from '../src/model'
import { hikeName } from '../src/release-index'
import { commonName, leads } from '../src/species-list'

const mile = 1609.344
/** Fewer reports than this say little about a hike. A quieter hike with nothing above it may use the lower one. */
export const minVisits = 5
export const quietVisits = 3
/** Pulls small hikes towards the statewide rate, as if they had this many average visits more. */
const prior = 20
const round = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places

/**
 * Pets, livestock, escaped cage birds and other animals people brought to California,
 * by scientific name. They stay in every trail guide, but a hike isn't known for them.
 */
const introduced = new Set(['Alectoris chukar', 'Aix galericulata', 'Alopochen aegyptiaca', 'Amazona finschi',
  'Amazona viridigenalis', 'Anolis sagrei', 'Anser anser', 'Anser cygnoides', 'Apalone spinifera', 'Aratinga nenday',
  'Bos taurus', 'Brotogeris chiriri', 'Cairina moschata', 'Canis familiaris', 'Canis lupus familiaris', 'Columba livia',
  'Cygnus olor', 'Didelphis virginiana', 'Equus asinus', 'Equus caballus', 'Euplectes franciscanus', 'Felis catus',
  'Gallus gallus', 'Hemidactylus turcicus', 'Lithobates catesbeianus', 'Lonchura punctulata', 'Mus musculus',
  'Nandayus nenday', 'Numida meleagris', 'Passer domesticus', 'Pavo cristatus', 'Phasianus colchicus', 'Podarcis siculus',
  'Pseudemys concinna', 'Psittacara erythrogenys', 'Psittacara mitratus', 'Psittacula krameri', 'Pycnonotus jocosus',
  'Rattus norvegicus', 'Rattus rattus', 'Sciurus carolinensis', 'Sciurus niger', 'Spilopelia chinensis',
  'Streptopelia decaocto', 'Sturnus vulgaris', 'Sus scrofa', 'Trachemys scripta', 'Vidua macroura', 'Xenopus laevis',
  'Zosterops simplex'])

type Candidate = Omit<Trail, 'lines' | 'rows' | 'sources'> & { rows: { id: string; k: number; n: number }[]; count: number }

/** Gathers trails as the build reads them, then writes the hikes. */
export function discoverHikes() {
  const hikes: Candidate[] = []
  const reports = new Map<string, number>()
  // Reports of an animal are compared with visits that could have recorded it: n counts its group's visits.
  const groupVisits: [visits: number, species: string][][] = []

  function visit(trail: Trail) {
    for (const row of trail.rows) reports.set(row.species_id, (reports.get(row.species_id) ?? 0) + row.k)
    groupVisits.push(trail.rows.map((row) => [row.n, row.species_id]))
    if (!hikeName(trail.name) || trail.length_m < mile || trail.length_m > 12 * mile) return
    const rows = trail.rows.filter((row) => row.k >= quietVisits)
    if (!rows.length) return
    const { lines: _lines, rows: _rows, sources: _sources, ...rest } = trail as Trail & { sources?: unknown }
    hikes.push({ ...rest, count: trail.rows.length, rows: rows.map(({ species_id, k, n }) => ({ id: species_id, k, n })) })
  }

  function write(release: string, output: string, taxa: Record<string, Species>, fragments: Record<string, string>,
    areaName: (id: string) => string | undefined) {
    const visits = new Map<string, number>()
    for (const rows of groupVisits) {
      const groups = new Map<string, number>()
      for (const [n, id] of rows) if (taxa[id]) groups.set(taxa[id].group, Math.max(groups.get(taxa[id].group) ?? 0, n))
      for (const [group, n] of groups) visits.set(group, (visits.get(group) ?? 0) + n)
    }
    const species: SpeciesRow[] = []
    const position = new Map<string, number>()
    const index = (s: Species, region: string) => {
      let at = position.get(s.id)
      if (at === undefined) {
        at = species.length
        position.set(s.id, at)
        species.push([s.id, commonName(s)!, s.group, chooseCritter(s), s.media?.url.startsWith('/') ? s.media.url : '', {}])
      }
      const months = species[at][5]
      const profile = s.profiles[region]?.month
      if (profile) months[region] = packMonths(profile.factors)
      if (s.profiles['*']?.month) months['*'] = packMonths(s.profiles['*'].month.factors)
      return at
    }
    const seen = new Set<string>()
    const cells: Record<string, HikeRow[]> = {}
    const best = new Map<string, { value: number; row: HikeRow }>()
    hikes.sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))
    // Pieces known only for mushrooms wait at the end, so they never take a name from a piece with animals.
    const queue = [...hikes]
    const waited = new Set<Candidate>()
    for (const hike of queue) {
      if (fragments[hike.id]) continue
      const area = areaName(hike.id) ?? hike.area ?? ''
      // A trail split into pieces shows once, as the piece with the most species.
      const key = hike.name + '\n' + area
      if (seen.has(key)) continue
      const all = hike.rows.flatMap(({ id, k, n }) => {
        const s = taxa[id]
        if (!s || !(leads(s.group) || s.group === 'Mushrooms') || !commonName(s) || introduced.has(s.scientific.split(' ').slice(0, 2).join(' '))) return []
        const typical = reports.get(id)! / visits.get(s.group)!
        const lift = (k + prior * typical) / (n + prior) / typical
        // The list says each animal is reported here more than on most trails.
        if (lift < 1.2) return []
        return [{ s, visits: k, lift, season: seasonOf(s.profiles[hike.region]?.month?.factors, s.profiles['*']?.month?.factors) }]
      })
      // Animals and mushrooms are shown apart, so neither sets the bar for the other.
      const animals = [true, false].flatMap((animal) => {
        const rows = all.filter((a) => leads(a.s.group) === animal)
        const steady = rows.filter((a) => a.visits >= minVisits)
        return steady.length ? steady : rows
      })
      if (!animals.some((a) => leads(a.s.group)) && !waited.has(hike)) {
        if (animals.length) queue.push(hike)
        waited.add(hike)
        continue
      }
      // Keep, for each filter, the two leading animals of every month: all a card or badge can show.
      const kept = new Set<(typeof animals)[number]>()
      const leaders: { filter: string; month: number; value: number }[] = []
      for (const { id: filter, match } of animalGroups) {
        const inGroup = animals.filter((a) => match(a.s.group))
        for (let month = 0; month < 12 && inGroup.length; month++) {
          const order = inGroup.map((a) => ({ a, value: signature(a, month) })).sort((a, b) => b.value - a.value || a.a.s.id.localeCompare(b.a.s.id))
          order.slice(0, filter === 'all' ? 3 : 2).forEach(({ a }) => kept.add(a))
          leaders.push({ filter, month, value: order[0].value })
        }
      }
      if (!kept.size) continue
      seen.add(key)
      const row: HikeRow = [hike.id, hike.name, area, round(hike.anchor[0], 4), round(hike.anchor[1], 4), Math.round(hike.length_m),
        hike.gain_m === null || hike.gain_m === undefined ? null : Math.round(hike.gain_m), hike.count, hike.region,
        [...kept].flatMap((a) => [index(a.s, hike.region), a.visits, round(Math.min(a.lift, 999), a.lift < 10 ? 1 : 0)])]
      const cell = cellOf(hike.anchor)
      ;(cells[cell] ??= []).push(row)
      // Half-degree squares spread the statewide hikes over the map.
      const square = Math.floor(hike.anchor[0] * 2) + '_' + Math.floor(hike.anchor[1] * 2)
      for (const { filter, month, value } of leaders) {
        const slot = [square, filter, month].join()
        if (value > (best.get(slot)?.value ?? 0)) best.set(slot, { value, row })
      }
    }
    const count = Object.values(cells).reduce((sum, rows) => sum + rows.length, 0)
    if (!count) return undefined
    const files: Record<string, string> = {}
    for (const [cell, rows] of Object.entries(cells)) files[`cell-${cell}.json`] = JSON.stringify(rows)
    const top = [...new Set([...best.values()].map(({ row }) => row))]
    files['index.json'] = JSON.stringify({ species, cells: Object.keys(cells).sort(), top } satisfies DiscoverIndex)
    const digest = createHash('sha256')
    for (const name of Object.keys(files).sort()) digest.update(name).update(files[name])
    const path = discoverPath(release) + digest.digest('hex').slice(0, 12)
    const target = join(output, path.slice(1))
    mkdirSync(target, { recursive: true })
    for (const [name, text] of Object.entries(files)) writeFileSync(join(target, name), text)
    console.log('Discovery map', count, 'day hikes,', top.length, 'statewide,', species.length, 'species')
    return path
  }
  return { visit, write }
}
