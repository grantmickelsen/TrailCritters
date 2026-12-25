import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import type { Meta } from '../src/model'
import { rankSearch, searchEntries } from '../src/release-index'
import { withName, type NameFix } from '../src/species-names'
import { taxon } from '../src/data'
import { writeSearchIndex } from '../tools/release-index'
import { loadNameFixes, writeNameFixes } from '../tools/species-names'

const elk: NameFix = { name: 'Elk', scientific: 'Cervus canadensis', aliases: ['Red Deer', 'Cervus elaphus', 'Tule Elk'] }
const deer = { id: '7', name: 'Red Deer', scientific: 'Cervus elaphus', group: 'Mammals', aliases: ['Hart'] }
const dirs: string[] = []
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'tc-names-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.unstubAllGlobals()
})

test('a correction renames a species and keeps its old names searchable', () => {
  expect(withName(deer, elk)).toMatchObject({
    name: 'Elk', scientific: 'Cervus canadensis', aliases: ['Hart', 'Red Deer', 'Cervus elaphus', 'Tule Elk'],
  })
  expect(withName(deer, undefined)).toBe(deer)
})

test('a mushroom is moved out of Fungi, and no other group can be set', () => {
  const chanterelle: NameFix = { name: 'Golden Chanterelle', scientific: 'Cantharellus californicus', aliases: [], group: 'Mushrooms' }
  const release = { id: '9', name: 'Cantharellus californicus', scientific: 'Cantharellus californicus', group: 'Fungi' }
  expect(withName(release, chanterelle)).toMatchObject({ name: 'Golden Chanterelle', group: 'Mushrooms' })
  const dir = scratch()
  writeFileSync(join(dir, 'r1.json'), JSON.stringify({ release: 'r1', species: { 9: chanterelle } }))
  expect(loadNameFixes('r1', dir).get('9')).toEqual(chanterelle)
  writeFileSync(join(dir, 'r1.json'), JSON.stringify({ release: 'r1', species: { 9: { ...chanterelle, group: 'Birds' } } }))
  expect(() => loadNameFixes('r1', dir)).toThrow(/Invalid species name correction/)
})

test('corrections are read only for their own release', () => {
  const dir = scratch()
  writeFileSync(join(dir, 'r1.json'), JSON.stringify({ release: 'r2', species: { 7: elk } }))
  expect(() => loadNameFixes('r1', dir)).toThrow(/another release/)
  expect(loadNameFixes('r3', dir).size).toBe(0)
  writeFileSync(join(dir, 'r2.json'), JSON.stringify({ release: 'r2', species: { 7: { ...elk, was: 'Red Deer' } } }))
  expect(loadNameFixes('r2', dir).get('7')).toEqual(elk)
})

test('search finds a corrected species by new and old names without touching release files', () => {
  const data = scratch()
  const output = scratch()
  const source = join(data, 'r1')
  mkdirSync(source)
  const search = Array.from({ length: 8 }, (_, i) => ({ path: `search-${i}.json`, grams: [] }))
  writeFileSync(join(source, 'meta.json'), JSON.stringify({ manifest: 'index.json' }))
  writeFileSync(join(source, 'index.json'), JSON.stringify({ search }))
  for (const { path } of search) writeFileSync(join(source, path), '[]')
  const original = JSON.stringify([{ id: '7', kind: 'species', name: 'Red Deer', terms: ['cervus elaphus', 'red deer'] }])
  writeFileSync(join(source, 'search-3.json'), original)

  const trails = new Map([['t1', { length_m: 3200, count: 0 }]])
  writeFileSync(join(source, 'search-4.json'), JSON.stringify([
    { id: 't1', kind: 'trail', name: 'Elk Trail', area: 'Elk Park', anchor: [-122.123456, 38.5], terms: ['elk trail'] },
  ]))
  const path = writeSearchIndex('r1', data, output, trails, {}, new Map([['7', elk]]))
  expect(path).toMatch(/^\/search-v3\/r1\/[0-9a-f]{12}\/index\.json$/)
  expect(readFileSync(join(source, 'search-3.json'), 'utf8')).toBe(original)
  const index = JSON.parse(readFileSync(join(output, path), 'utf8'))
  expect(index.species).toEqual([['7', 'Elk', '', '', [], ['cervus canadensis', 'cervus elaphus', 'red deer', 'tule elk']]])
  expect(index.trails).toEqual([['t1', 'Elk Trail', 0, -122.1235, 38.5, 3200, 0, []]])
  const entries = searchEntries(index)
  expect(rankSearch(entries, 'tule', [-180, -90, 180, 90], [0, 0]).map((hit) => hit.name)).toEqual(['Elk'])
  expect(rankSearch(entries, 'red deer', [-180, -90, 180, 90], [0, 0]).map((hit) => hit.name)).toEqual(['Elk'])
})

test('species pages read from the release show the corrected name', async () => {
  const output = scratch()
  expect(writeNameFixes('r1', new Map([['7', elk]]), output)).toBe('/species-names-v1/r1')
  const files: Record<string, unknown> = {
    '/data/r1/index.json': { species: { 7: 'species-0.json', 8: 'species-0.json' } },
    '/data/r1/species-0.json': { 7: deer, 8: { ...deer, id: '8', name: 'Coyote', scientific: 'Canis latrans' } },
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const local = url.startsWith('/species-names-v1/') ? join(output, url) : undefined
    const body = local ? readFileSync(local, 'utf8') : JSON.stringify(files[url])
    return new Response(body, { status: local || files[url] ? 200 : 404 })
  }))
  const meta = { release: 'r1', manifest: 'index.json', speciesNames: '/species-names-v1/r1' } as Meta
  expect(await taxon(meta, '7')).toMatchObject({ name: 'Elk', scientific: 'Cervus canadensis' })
  expect(await taxon(meta, '8')).toMatchObject({ name: 'Coyote' })
  expect(await taxon({ ...meta, speciesNames: undefined }, '7')).toMatchObject({ name: 'Red Deer' })
})
