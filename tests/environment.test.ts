import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { expect, test } from 'vitest'
import type { Grid } from '../src/terrain'
import { habitat, windField } from '../src/ecology'
import { packedFlora } from '../src/observations'
import type { Reading } from '../src/model'

const { release } = JSON.parse(readFileSync('public/data/current.json', 'utf8'))
const grids: Record<string, Grid> = JSON.parse(
  gunzipSync(readFileSync('public/terrain/' + release + '/0.bin')).toString(),
)
const now = Date.parse('2026-12-11T18:00Z')
const weather: Reading = { W: 0, C: 0, T: 2, rain: 0, hour: 0, r48: 0, r168: 0, at: now }

test('the packaged map distinguishes redwoods, Mojave scrub and the Emerald Bay shoreline', () => {
  for (const grid of Object.values(grids)) expect(packedFlora(grid.flora)?.height.length).toBe(128 ** 2)
  for (const [id, kind] of [
    ['t-1', 'redwood'],
    ['t-2', 'joshua'],
    ['t-10', 'pine'],
  ]) {
    const grid = grids[id]
    const { cells } = habitat(grid, { now, flora: packedFlora(grid.flora) }, false)
    expect(cells.some((c) => c.kind === kind)).toBe(true)
    expect(cells.every((c, i) => grid.cover[i] !== 80 || c.kind === 'bare')).toBe(true)
  }
})
test('winds blow downwind and gusts travel across the terrain', () => {
  const w = (W: number, gust: number, direction: number) => windField({ ...weather, W, gust, direction })
  expect(w(15, 32, 270).east).toBeCloseTo(1)
  expect(w(15, 32, 0).south).toBeCloseTo(1)
  expect(w(0, 0, 180).strength(3, 1)).toBe(0)
  const gentle = w(5, 5, 270),
    storm = w(38, 74, 270)
  for (const t of [0, 1, 5, 10]) expect(storm.strength(t, 0.4)).toBeGreaterThan(gentle.strength(t, 0.4))
  expect(storm.strength(5, 0.4)).not.toBe(storm.strength(6, 0.4))
  expect(storm.strength(5, 0.4)).toBeCloseTo(storm.strength(5 + (0.2 * 16) / storm.speed, 0.6))
})
test('seasonal grass, partial satellite coverage and modeled snow preserve water and missing pixels', () => {
  const grid: Grid = {
    size: 2,
    z: [1000, 1000, 1000, 1000],
    cover: [30, 30, 30, 80],
    bounds: [-122, 37, -121.99, 37.01],
  }
  const spring = habitat(grid, { now: Date.parse('2026-03-15') }, false)
  const summer = habitat(grid, { now: Date.parse('2026-08-15') }, false)
  expect(spring.cells[0].green).toBeGreaterThan(summer.cells[0].green)
  const scene = habitat(
    grid,
    {
      now,
      reading: { ...weather, snowDepth: 0.24 },
      satellite: { date: '2026-12-10', green: new Float32Array([0.75, NaN, 0.1, NaN]) },
    },
    false,
  )
  expect(scene.cells[0].green).toBeGreaterThan(scene.cells[2].green)
  expect(scene.cells[1].green).toBe(habitat(grid, { now, reading: weather }, false).cells[1].green)
  expect(scene.cells[0].snow).toBeGreaterThan(0.7)
  expect(scene.cells[3].snow).toBe(0)
})
