import { expect, test } from 'vitest'
import type { Species } from '../src/model'
import { commonName, displayName, inFilter, leads, rankReports, reportCounts } from '../src/species-list'

const species = (id: string, name: string, scientific: string, group: string) =>
  ({ id, name, scientific, group }) as Species
const taxa = {
  jay: species('jay', "Steller's Jay", 'Cyanocitta stelleri', 'Birds'),
  squirrel: species('squirrel', 'California Ground Squirrel', 'Otospermophilus beecheyi', 'Mammals'),
  penstemon: species('penstemon', 'Penstemon newberryi', 'Penstemon newberryi', 'Plants'),
  lizard: species('lizard', 'western fence lizard', 'Sceloporus occidentalis', 'Reptiles'),
  chipmunk: species('chipmunk', 'Tamias merriami', 'Tamias merriami', 'Mammals'),
  moth: species('moth', 'Cinnabar moth', 'Tyria jacobaeae', 'Insects'),
  chanterelle: species('chanterelle', 'Golden Chanterelle', 'Cantharellus californicus', 'Mushrooms'),
  lichen: species('lichen', 'Usnea intermedia', 'Usnea intermedia', 'Fungi'),
  salamander: species('salamander', 'Ensatina', 'Ensatina eschscholtzii', 'Amphibians'),
}
const rows = [
  { species_id: 'penstemon', k: 19 },
  { species_id: 'lizard', k: 8 },
  { species_id: 'squirrel', k: 26 },
  { species_id: 'jay', k: 30 },
  { species_id: 'chipmunk', k: 8 },
  { species_id: 'moth', k: 2 },
  { species_id: 'salamander', k: 2 },
].map((row) => ({ ...row, s: taxa[row.species_id as keyof typeof taxa] }))

test('the list ranks by reports, then by displayed name', () => {
  const ranked = rankReports(rows, reportCounts(rows))
  expect(ranked.map((row) => [row.name, row.count])).toEqual([
    ["Steller's Jay", 30],
    ['California Ground Squirrel', 26],
    ['Penstemon newberryi', 19],
    ['Tamias merriami', 8],
    ['Western Fence Lizard', 8],
    ['Cinnabar Moth', 2],
    ['Ensatina', 2],
  ])
  expect(ranked.find((row) => row.species_id === 'chipmunk')?.scientificOnly).toBe(true)
  expect(ranked.find((row) => row.species_id === 'jay')?.scientificOnly).toBe(false)
  // Input order never changes the result.
  expect(rankReports([...rows].reverse(), reportCounts(rows))).toEqual(ranked)
})

test('mushrooms have their own filter, apart from lichens and other fungi', () => {
  const shown = (filter: 'animals' | 'mushrooms' | 'plants') =>
    Object.values(taxa).filter((s) => inFilter(filter, s.group)).map((s) => s.id)
  expect(shown('mushrooms')).toEqual(['chanterelle'])
  expect(shown('plants')).toEqual(['penstemon', 'lichen'])
  expect(shown('animals')).not.toContain('chanterelle')
})

test('animals lead; bugs, mushrooms, plants and lichens wait behind a filter', () => {
  const ranked = rankReports(rows, reportCounts(rows))
  expect(ranked.filter((row) => inFilter('animals', row.s.group)).map((row) => row.species_id))
    .toEqual(['jay', 'squirrel', 'chipmunk', 'lizard', 'salamander'])
  expect(ranked.filter((row) => inFilter('plants', row.s.group)).map((row) => row.species_id)).toEqual(['penstemon'])
  expect(ranked.filter((row) => inFilter('bugs', row.s.group)).map((row) => row.species_id)).toEqual(['moth'])
  expect(ranked.filter((row) => inFilter('herps', row.s.group)).map((row) => row.species_id))
    .toEqual(['lizard', 'salamander'])
  expect(ranked.filter((row) => inFilter('all', row.s.group))).toHaveLength(rows.length)
  expect(['Mammals', 'Birds', 'Reptiles', 'Amphibians', 'Fish'].every(leads)).toBe(true)
  expect(['Insects', 'Plants', 'Fungi', 'Mushrooms'].some(leads)).toBe(false)
})

test('a route keeps whole-trail counts for the species reported along it', () => {
  const sections: { reports: Record<string, [number, number]> }[] = [
    { reports: { jay: [45, 60], squirrel: [59, 68] } },
    { reports: { jay: [27, 31], penstemon: [18, 78] } },
  ]
  const counts = reportCounts(rows, sections)
  // Section visits overlap, so they are never added up: a route can't exceed the whole trail.
  expect(Object.fromEntries(counts)).toEqual({ jay: 30, squirrel: 26, penstemon: 19 })
  expect(rankReports(rows, counts).map((row) => [row.species_id, row.count])).toEqual([
    ['jay', 30],
    ['squirrel', 26],
    ['penstemon', 19],
  ])
  for (const row of rows) expect(counts.get(row.species_id) ?? 0).toBeLessThanOrEqual(row.k)
  expect(reportCounts(rows, []).size).toBe(0)
})

test('common names follow one display rule and are never invented', () => {
  const name = (name: string, scientific = 'Genus species') => commonName({ name, scientific })
  expect(name('trailside grasshopper')).toBe('Trailside Grasshopper')
  expect(name("Bosc’s Fringe-toed lizard")).toBe('Bosc’s Fringe-toed Lizard')
  expect(name('Red and Black Long-horned Beetle')).toBe('Red and Black Long-horned Beetle')
  expect(name('Douglas-fir tussock moth')).toBe('Douglas-fir Tussock Moth')
  expect(name("McCown's Longspur")).toBe("McCown's Longspur")
  expect(name('  Western   red bat ')).toBe('Western Red Bat')
  expect(name('Pacific Diver/Loon')).toBe('Pacific Loon')
  expect(name('White-billed Diver/Yellow-billed Loon')).toBe('Yellow-billed Loon')
  expect(name('Herring Gull (American)')).toBe('American Herring Gull')
  expect(name('WHWA', 'Motacilla alba')).toBeNull()
  expect(name('Tamias merriami', 'Tamias merriami')).toBeNull()
  expect(name('tamias  merriami', 'Tamias merriami')).toBeNull()
  expect(displayName({ name: 'WHWA', scientific: 'Motacilla alba' })).toBe('Motacilla alba')
  expect(displayName({ name: 'Anas acuta x platyrhynchos', scientific: 'Anas acuta x platyrhynchos' }))
    .toBe('Anas acuta × platyrhynchos')
})
