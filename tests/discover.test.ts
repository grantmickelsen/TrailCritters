import { expect, test } from 'vitest'
import { cellsIn, packMonths, pickHikes, placeBadges, readHike, seasonOf, signature, unpackMonths,
  type HikeRow, type SpeciesRow } from '../src/discover'
import { archiveFor } from '../src/topo'

const always = 'z'.repeat(12)
const species: SpeciesRow[] = [
  ['elk', 'Elk', 'Mammals', 'deer', '', { '*': always }],
  ['jay', "Steller's Jay", 'Birds', 'jay', '', { '*': always }],
  // Regional reports peak in December, but statewide it is a summer animal.
  ['skink', 'Skink', 'Reptiles', 'lizard', '', { '*': '000zzzzzz000', 5: '000000000zzz' }],
]
const row = (id: string, lon: number, animals: number[], region = '6'): HikeRow =>
  [id, id, 'Park', lon, 37.5, 3000, 100, 40, region, animals]
const hikes = (...rows: HikeRow[]) => rows.map((r) => readHike(r, species))
const box: [number, number, number, number] = [-123, 37, -122, 38]

test('month patterns survive packing', () => {
  const months = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 0]
  unpackMonths(packMonths(months)).forEach((level, i) => expect(level).toBeCloseTo(months[i], 1))
})

test('a month counts only as far as the region and the state both support it', () => {
  expect(seasonOf([1, 0.2], [0.3, 0.9])).toEqual([0.3, 0.2])
  expect(seasonOf(undefined, [0.3])).toEqual([0.3])
  expect(seasonOf(undefined, undefined)).toBeUndefined()
})

test('a hike is left out of months when none of its animals is about', () => {
  const list = hikes(row('a', -122.5, [2, 20, 30], '5'))
  expect(pickHikes(list, box, 11, 'all')).toEqual([])
  const summer = hikes(row('a', -122.5, [2, 20, 30]))
  expect(pickHikes(summer, box, 5, 'all')[0].lead.name).toBe('Skink')
  expect(pickHikes(summer, box, 11, 'all')).toEqual([])
})

test('hikes in view are led by their most telling animal, without repeating one', () => {
  const list = hikes(row('a', -122.5, [0, 100, 40, 1, 60, 20]), row('b', -122.4, [0, 90, 40, 1, 60, 20]), row('far', -120, [0, 500, 99]))
  const picks = pickHikes(list, box, 0, 'all')
  expect(picks.map((p) => [p.hike.id, p.lead.name])).toEqual([['a', 'Elk'], ['b', "Steller's Jay"]])
  expect(picks[1].animals.map((a) => a.name)).toEqual(["Steller's Jay", 'Elk'])
  expect(pickHikes(list, box, 0, 'birds').map((p) => p.lead.name)).toEqual(["Steller's Jay", "Steller's Jay"])
})

test('one very rare animal does not outweigh one seen on most visits', () => {
  expect(signature({ visits: 191, lift: 60 }, 0)).toBeGreaterThan(signature({ visits: 5, lift: 900 }, 0))
})

test('badges keep clear of each other, the edges and the map buttons', () => {
  const picks = pickHikes(hikes(row('a', -122.9, [0, 100, 40]), row('b', -122.89, [0, 90, 40]), row('c', -122.5, [0, 80, 40]),
    row('d', -122.1, [0, 70, 40])), box, 0, 'all')
  const project = ([x]: [number, number]) => ({ x: (x + 123) * 1000, y: 200 })
  const place = (keep?: string) => placeBadges(picks, project, [50, 50, 950, 350], { count: 9, dx: 120, dy: 90 }, [[850, 150, 950, 400]], keep)
    .map((b) => b.hike.id).sort()
  expect(place()).toEqual(['a', 'c'])
  // The hike being previewed keeps its badge.
  expect(place('b')).toEqual(['b', 'c'])
})

test('a view maps to the one-degree squares it touches', () => {
  expect(cellsIn([-122.6, 37.2, -121.5, 38.1]).sort()).toEqual(['-122_37', '-122_38', '-123_37', '-123_38'])
})

test('a terrain tile is looked up in the archive that holds its id', () => {
  const archives: [string, number, number][] = [['dem-0', 10, 20], ['dem-1', 25, 40], ['dem-2', 41, 60]]
  expect([9, 10, 20, 22, 25, 41, 60, 61].map((id) => archiveFor(archives, id)))
    .toEqual([undefined, 'dem-0', 'dem-0', undefined, 'dem-1', 'dem-2', 'dem-2', undefined])
})
