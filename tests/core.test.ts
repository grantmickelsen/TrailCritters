import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { badge, intersects, localDate, score, solar, weatherFactor } from '../src/model'
import type { Line, Species } from '../src/model'
import { life, merge, validate } from '../src/storage'
import { parse } from '../src/weather'

const line = {
  anchor: [-120, 38],
  lines: [
    [
      [-121, 38],
      [-119, 38],
    ],
  ],
  bounds: [-121, 38, -119, 38],
  region: '1',
} as Line
const now = Date.parse('2026-03-08T17:00:00Z')
test('California clocks, profiles, badges and line intersections', () => {
  expect(localDate(Date.parse('2026-03-08T07:59:00Z'))).toBe('2026-03-07')
  expect(solar(now, line.anchor).hour).toBe(10)
  expect(intersects(line, [-120.1, 37.9, -119.9, 38.1])).toBe(true)
  expect(intersects(line, [-120.1, 38.1, -119.9, 38.2])).toBe(false)
  const species = {
    profiles: {
      '*': { month: { factors: Array(12).fill(0.75) }, time: { factors: Array(4).fill(0.8) } },
    },
  } as unknown as Species
  expect(score(0.2, species, line, now)).toBeCloseTo(0.12)
  expect(score(0.2, { ...species, profiles: {} }, line, now)).toBe(0.2)
  expect([0.049, 0.05, 0.1, 0.5, 0.8].map((x) => badge(x).label)).toEqual([
    'Rarely recorded',
    'Lucky find',
    'Look carefully',
    'Often seen',
    'Easy to spot',
  ])
})
test('completed hours, precedence and missing data', () => {
  const data = {
    current: {
      temperature_2m: 22,
      wind_speed_10m: 8,
      cloud_cover: 5,
      precipitation: 1,
      time: now / 1000,
    },
    hourly: {
      time: Array.from({ length: 169 }, (_, i) => now / 1000 + (1 - i) * 3600),
      precipitation: [500, ...Array(168).fill(1)],
    },
  }
  const w = parse(data, now)
  expect([w.r48, w.r168]).toEqual([48, 168])
  expect(weatherFactor('Reptiles', 1, 10, w)).toBe(0.8)
  expect(weatherFactor('Plants', 1, 10, w)).toBe(1)
  data.hourly.precipitation.pop()
  expect(() => parse(data, now)).toThrow()
})
test('validate all entries and merge snapshots in one transaction', async () => {
  const row = {
    trailName: '<em>Ridge</em>',
    speciesName: 'Quail',
    localDate: '2024-02-29',
    trailId: 'old',
    speciesId: 's',
  }
  const data = {
    format: 'trailcritters-life-list',
    version: 1,
    exportedAt: new Date().toISOString(),
    entries: [row, row],
  }
  const aliases = { trail: { old: 'new' }, species: {}, retired: {} }
  const rows = validate(data, aliases)
  expect(await merge(rows)).toBe(1)
  expect(await merge(rows)).toBe(0)
  expect(() =>
    validate({ ...data, entries: [row, { ...row, localDate: '2025-02-29' }] }, aliases),
  ).toThrow(/1/)
  expect(await life()).toEqual([{ ...row, trailId: 'new' }])
})
