import { expect, test } from 'vitest'
import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { chooseCritter } from '../src/critter'
import { contourStep, flatGrid, sunlight, terrain, tilt, type Grid } from '../src/terrain'
import type { Point, Trail } from '../src/model'

test('the published Rubicon route follows both shores of Emerald Bay and clears the cutaway', () => {
  const { release } = JSON.parse(readFileSync('public/data/current.json', 'utf8'))
  const root = 'public/data/' + release + '/'
  const index = JSON.parse(readFileSync(root + 'index.json', 'utf8'))
  const trail: Trail = JSON.parse(readFileSync(root + index.trail['t-10'], 'utf8'))['t-10']
  const grid: Grid = JSON.parse(
    gunzipSync(readFileSync('public/terrain/' + release + '/0.bin')).toString(),
  )['t-10']
  const model = terrain(
    grid,
    trail.lines,
    false,
    sunlight(Date.parse('2026-06-21T17:00Z'), trail.anchor),
  )
  const [w, s, e, n] = grid.bounds
  const water = model.waterAt!
  // A point in the open bay must stay wet even if the mask is accidentally inverted or erased.
  expect(water((-120.098 - w) / (e - w), (n - 38.956) / (n - s))).toBeGreaterThan(0.9)
  expect(model.routes).toHaveLength(1)
  const route = model.routes[0]
  expect(route.length).toBeGreaterThan(200)
  expect(trail.bounds[0]).toBeLessThan(-120.107)
  expect(trail.bounds[1]).toBeLessThan(38.95)
  expect(trail.bounds[3]).toBeGreaterThan(38.965)
  let wet = 0
  for (let i = 1; i < route.length; i++) {
    const [a, b] = route[i - 1],
      [u, v] = route[i]
    const steps = Math.ceil((Math.hypot(u - a, v - b) * (n - s) * 111320) / 2)
    for (let j = 0; j < steps; j++)
      if (water(a + ((u - a) * j) / steps, b + ((v - b) * j) / steps) >= 0.5) wet++
  }
  expect(wet).toBe(0)
  const rim = model.vertices.filter(({ u, v }) => u === 0 || v === 0 || u === 1 || v === 1)
  expect(
    route.every(([x, y, z]) => rim.every(({ u, v, h }) => h - z < tilt * Math.hypot(u - x, v - y))),
  ).toBe(true)
})

test('solar position uses the trail coordinates and the absolute time', () => {
  const yosemite: Point = [-119.546, 37.73]
  const summer = sunlight(Date.parse('2026-06-21T20:00Z'), yosemite)
  expect((summer.altitude * 180) / Math.PI).toBeCloseTo(75.7, 0)
  expect(summer.south).toBeGreaterThan(0)
  expect(Math.abs(summer.east)).toBeLessThan(0.02)
  const morning = Date.parse('2026-03-20T16:00Z')
  expect(sunlight(morning, yosemite).east).toBeGreaterThan(0.8)
  expect(sunlight(morning, [-124, 41]).up).toBeLessThan(sunlight(morning, yosemite).up)
  expect(sunlight(Date.parse('2026-03-21T00:00Z'), yosemite).east).toBeLessThan(-0.8)
  expect(sunlight(Date.parse('2026-03-21T07:00Z'), yosemite).direct).toBe(0)
})

test('a ridge blocks low sun on the opposite side and casts no direct light at night', () => {
  const grid: Grid = {
    size: 5,
    bounds: [-120, 37, -119.999, 37.001],
    cover: Array(25).fill(10),
    z: Array.from({ length: 25 }, (_, i) => (i % 5 === 2 ? 300 : 0)),
  }
  const light = (time: string) =>
    terrain(grid, [], false, sunlight(Date.parse(time), [-120, 37])).vertices
  const morning = light('2026-03-20T15:00Z')
  const evening = light('2026-03-21T01:00Z')
  expect(morning[10].direct).toBe(0)
  expect(morning[14].direct).toBeGreaterThan(0)
  expect(evening[10].direct).toBeGreaterThan(0)
  expect(evening[14].direct).toBe(0)
  expect(light('2026-03-21T07:00Z').every((p) => !p.direct)).toBe(true)
})

test('transition tiles follow familiar animals, taxonomy, and direct trail searches', () => {
  for (const [name, group, kind] of [
    ['Great Horned Owl', 'Birds', 'owl'],
    ['California Quail', 'Birds', 'quail'],
    ['Mule Deer', 'Mammals', 'deer'],
    ['Bobcat', 'Mammals', 'bobcat'],
    ['Gray Fox', 'Mammals', 'fox'],
    ['Western Fence Lizard', 'Reptiles', 'lizard'],
    ['Pacific Tree Frog', 'Amphibians', 'frog'],
    ['Monarch', 'Insects', 'butterfly'],
    ['Steller’s Jay', 'Birds', 'jay'],
    ['Acorn Woodpecker', 'Birds', 'woodpecker'],
    ['Garter Snake', 'Reptiles', 'snake'],
    ['Fox Squirrel', 'Mammals', 'squirrel'],
    ['Deer Mouse', 'Mammals', 'rodent'],
    ['Arizona Alligator Lizard', 'Reptiles', 'lizard'],
    ['Southern California Legless Lizard', 'Reptiles', 'reptile'],
  ])
    expect(chooseCritter({ name, group })).toBe(kind)
  expect(chooseCritter({ name: 'Mylabris quadripunctata', group: 'Insects', order: 'Coleoptera' })).toBe('beetle')
  expect(chooseCritter({ name: 'Haploembia tarsalis', group: 'Insects', order: 'Embioptera' })).toBe('insect')
  expect(chooseCritter({ name: 'Myotis evotis', group: 'Mammals', order: 'Chiroptera' })).toBe('bat')
  expect(chooseCritter({ name: 'Bird without an order', group: 'Birds' })).toBe('bird')
  expect(chooseCritter()).toBe('trail')
})

test('the route follows the height grid across sparse segments and keeps disconnected paths separate', () => {
  const sun = sunlight(Date.parse('2026-06-21T20:00Z'), [-120, 36])
  const model = terrain(
    {
      bounds: [-120, 36, -119, 37],
      size: 3,
      cover: Array(9).fill(10),
      z: [0, 0, 0, 0, 3048, 0, 0, 0, 0],
    },
    [
      [
        [-120, 36.5],
        [-119, 36.5],
      ],
      [
        [-120, 37],
        [-120, 36],
      ],
    ],
    false,
    sun,
  )
  expect(model.range).toBeCloseTo(1000)
  expect(model.step).toBe(50)
  expect(model.routes).toHaveLength(2)
  expect(model.routes[0][2]).toEqual([0.5, 0.5, model.height(0.5, 0.5)])
  expect(model.routes[0][2][2]).toBeGreaterThan(0)
  expect(model.routes[1].every((p) => p[2] === 0)).toBe(true)
  expect(contourStep(0)).toBe(1)
  expect(terrain(flatGrid([-120, 36, -120, 37]), [], true, sun).range).toBe(0)
})

test('the animation lands beyond the gaps between the mapped pieces of Park Trail', () => {
  const southEnd: Point = [-122.47336, 37.7873253]
  const lines: Point[][] = [
    [[-122.4692999, 37.7950029], southEnd],
    [[-122.4690116, 37.7955843], [-122.4692936, 37.7950098]],
    [[-122.4672023, 37.8010158], [-122.4690172, 37.7955963]],
    [[-122.467098, 37.8009594], [-122.4669398, 37.8025127]],
  ]
  const grid = flatGrid([-122.47336, 37.7873253, -122.4669389, 37.8025127])
  const sun = sunlight(Date.parse('2026-06-21T20:00Z'), southEnd)
  const model = terrain(grid, lines, false, sun)
  expect(model.routes).toHaveLength(4)
  expect(model.landing).toEqual(model.routes[0].at(-1))
  const reordered = terrain(grid, [...lines].reverse(), false, sun)
  expect(reordered.landing).toEqual(model.landing)
})

test('connected loops have no preferred landing and junctions are skipped in favor of an open end', () => {
  const a: Point = [-120, 36], b: Point = [-120, 36.01], c: Point = [-119.99, 36.01]
  const grid = flatGrid([-120, 36, -119.99, 36.01])
  const sun = sunlight(Date.parse('2026-06-21T20:00Z'), a)
  expect(terrain(grid, [[a, b, c, a]], false, sun).landing).toBeUndefined()
  expect(terrain(grid, [[a, b], [b, c], [c, a]], false, sun).landing).toBeUndefined()

  const junction: Point = [-120, 36.005]
  const model = terrain(grid, [[junction, c], [a, [-120, 36.006]]], false, sun)
  expect(model.landing).toEqual(model.routes[0].at(-1)?.map((value) => expect.closeTo(value)))
})
