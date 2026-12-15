import { expect, test } from 'vitest'
import type { FeaturedSighting, Point, ReportArea, Species, Trail } from '../src/model'
import { chooseSighting } from '../src/featured-sighting'
import { featuredSightings, miniMap } from '../tools/featured-sightings'

const mile = 1609.344
const species = (id: string, name: string, group: string, peak = 6): Species => ({
  id, name, scientific: name + ' sp.', group, description: null, taxon: null, habitats: {},
  profiles: { '*': { month: { factors: Array.from({ length: 12 }, (_, m) => m === peak ? 1 : 0.2), support: [], best: peak }, time: null } },
  media: null,
})
const taxa: Record<string, Species> = {
  jay: species('jay', "Steller's Jay", 'Birds', 6),
  squirrel: species('squirrel', 'California Ground Squirrel', 'Mammals', 4),
  oak: species('oak', 'Quercus chrysolepis', 'Plants'),
  moth: species('moth', 'Ceanothus Silk Moth', 'Insects'),
}
const path = (x: number): Point[] => [[-119.55 + x, 37.72], [-119.54 + x, 37.73]]
const trail = (id: string, name: string, miles: number, rows: Record<string, number>): Trail => ({
  id, name, area: '', anchor: [-119.55, 37.72], rich: true, bounds: [0, 0, 0, 0], region: 'sierra',
  lines: [path(0), path(0.01)], length_m: miles * mile, gain_m: null, difficulty: null, habitats: [],
  rows: Object.entries(rows).map(([species_id, k]) => ({ species_id, k, n: k, base: 0, few: false })),
} as unknown as Trail)
const area = (label: string, x: number, reports: ReportArea['reports']): ReportArea => ({ label, lines: [path(x)], reports })

test('the featured sighting pool keeps day hikes with an animal reported on two or more stretches', () => {
  const trails: Record<string, Trail> = {
    mist: trail('mist', 'Mist Trail', 2.7, { jay: 30, squirrel: 26, oak: 40 }),
    long: trail('long', 'Bay Area Ridge Trail', 40, { jay: 90 }),
    piece: trail('piece', 'ADT - California - T - Seg 8', 4, { jay: 90 }),
    dupe: trail('dupe', 'Mist Trail', 1.2, { jay: 9 }),
    bugs: trail('bugs', 'Moth Walk', 2, { moth: 50 }),
  }
  const sections = {
    // The squirrel's 59 visits are all on one stretch; the jay is on both.
    mist: [area('Shared approach', 0, { jay: [45, 60], squirrel: [59, 68], oak: [90, 92] }),
      area('Mist Trail branch', 0.01, { jay: [27, 31], oak: [13, 78] })],
    long: [area('Section 1', 0, { jay: [80, 90] }), area('Section 2', 0.01, { jay: [80, 90] })],
    piece: [area('Section 1', 0, { jay: [80, 90] }), area('Section 2', 0.01, { jay: [80, 90] })],
    dupe: [area('Section 1', 0, { jay: [80, 90] }), area('Section 2', 0.01, { jay: [80, 90] })],
    bugs: [area('Section 1', 0, { moth: [80, 90] }), area('Section 2', 0.01, { moth: [80, 90] })],
  }
  const pool = featuredSightings(sections, (id) => trails[id], taxa, { dupe: 'mist' })
  expect(pool.map((p) => [p.trailName, p.speciesName])).toEqual([['Mist Trail', "Steller's Jay"]])
  const [mist] = pool
  expect(mist.wholeVisits).toBe(30)
  expect(mist.sections).toEqual([{ label: 'Shared approach', visits: 45 }, { label: 'Mist Trail branch', visits: 27 }])
  expect(mist.months[6]).toBe(1)
  expect(mist.map.sections).toHaveLength(2)
  expect(mist.map.marks).toHaveLength(2)
  // A release with sections but no qualifying hike must not lose the card silently.
  expect(() => featuredSightings({ bugs: sections.bugs }, (id) => trails[id], taxa)).toThrow(/featured sighting card/)
  expect(featuredSightings({}, () => undefined, taxa)).toEqual([])
})

test('the mini map fits the trail in a padded, north-up box', () => {
  const map = miniMap([[[-119.6, 37.7], [-119.5, 37.8]]], [{ lines: [[[-119.6, 37.7], [-119.55, 37.75]]] }])
  expect(Math.max(map.width, map.height)).toBe(116)
  expect(map.trail).toMatch(/^M8 \d+(\.\d)?L\d+(\.\d)? 8$/)
  expect(map.marks[0][1]).toBeGreaterThan(map.height / 2)
})

const pick = (trailId: string, anchor: Point, months: number[]) =>
  ({ trailId, anchor, months } as Partial<FeaturedSighting> as FeaturedSighting)

test('the card shows the nearest sighting, or rotates daily through what is in season', () => {
  const winter = Array.from({ length: 12 }, (_, m) => (m === 11 ? 1 : 0.1))
  const summer = Array.from({ length: 12 }, (_, m) => (m === 6 ? 1 : 0.1))
  const pool = [pick('yosemite', [-119.55, 37.72], summer), pick('reyes', [-122.95, 38.15], winter),
    pick('borrego', [-116.42, 33.27], winter), pick('pinnacles', [-121.2, 36.49], summer)]
  const december = Date.parse('2026-12-15T20:00:00Z')
  // A ZIP near San Diego picks Borrego, with the distance rounded to miles.
  const near = chooseSighting(pool, december, [-117.16, 32.72])!
  expect([near.sighting.trailId, near.why]).toEqual(['borrego', 'near'])
  expect(near.miles).toBeGreaterThan(50)
  expect(near.miles).toBeLessThan(80)
  // Without one, December rotates through the winter half of the pool, one pick a day.
  const days = Array.from({ length: 4 }, (_, d) => chooseSighting(pool, december + d * 86400000)!)
  expect(new Set(days.map((c) => c.sighting.trailId))).toEqual(new Set(['reyes', 'borrego']))
  expect(days[0].sighting.trailId).not.toBe(days[1].sighting.trailId)
  expect(days.every((c) => c.why === 'season' && c.month === 11)).toBe(true)
  // The same day gives the same pick, morning and evening in California.
  expect(chooseSighting(pool, Date.parse('2026-12-15T16:00:00Z'))!.sighting)
    .toBe(chooseSighting(pool, Date.parse('2026-12-16T07:00:00Z'))!.sighting)
  expect(chooseSighting(pool, Date.parse('2026-07-04T18:00:00Z'))!.sighting.months[6]).toBe(1)
  expect(chooseSighting([], december)).toBeUndefined()
})
