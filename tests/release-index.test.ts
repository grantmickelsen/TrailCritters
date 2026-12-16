import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { hasManifestKind, manifestEntry } from '../src/data'
import type { Meta, Point } from '../src/model'
import { singlePath, stretchLabel, stretchMiles } from '../src/report-sections'
import { hikeName } from '../tools/featured-sightings'
import { writeClientMeta, writeManifestParts } from '../tools/release-index'

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.unstubAllGlobals()
})
function release() {
  const data = mkdtempSync(join(tmpdir(), 'tc-release-'))
  const output = mkdtempSync(join(tmpdir(), 'tc-site-'))
  dirs.push(data, output)
  mkdirSync(join(data, 'r1'))
  const manifest = {
    trail: { 'osm-w-1': 'trail-0.json', 'osm-w-2': 'trail-1.json' },
    species: { 41663: 'species-0.json' },
    postings: { 41663: [{ path: 'posting-pack-0.bin', bounds: [0, 0, 1, 1], range: [10, 20] }] },
    sections: {},
    search: [{ path: 'search-0.json', grams: [] }],
  }
  writeFileSync(join(data, 'r1', 'meta.json'), JSON.stringify({ release: 'r1', schema: 1, manifest: 'index.json',
    hashes: { 'index.json': 'abc' } }))
  writeFileSync(join(data, 'r1', 'index.json'), JSON.stringify(manifest))
  return { data, output, manifest }
}

test('manifest parts answer each lookup from one small bucket', async () => {
  const { data, output, manifest } = release()
  const { manifestParts, manifestKinds } = writeManifestParts('r1', data, output)
  expect(manifestParts).toMatch(/^\/manifest-v1\/r1\/[0-9a-f]{12}$/)
  expect(manifestKinds).toEqual(['postings', 'sections', 'species', 'trail'])
  const fetched: string[] = []
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    fetched.push(url)
    return new Response(readFileSync(join(output, url)))
  }))
  const meta = { release: 'r1', manifest: 'index.json', manifestParts, manifestKinds } as Meta
  expect(await manifestEntry(meta, 'trail', 'osm-w-2')).toBe('trail-1.json')
  expect(await manifestEntry(meta, 'postings', '41663')).toEqual(manifest.postings[41663])
  expect(await manifestEntry(meta, 'species', 'missing')).toBeUndefined()
  expect(await manifestEntry(meta, 'nearby', '1,2')).toBeUndefined()
  expect([await hasManifestKind(meta, 'sections'), await hasManifestKind(meta, 'nearby')]).toEqual([true, false])
  expect(fetched.every((url) => url.startsWith(manifestParts + '/'))).toBe(true)
  expect(fetched.some((url) => url.endsWith('index.json'))).toBe(false)
})

test('the client meta drops only the publication hashes', () => {
  const { data, output } = release()
  const path = writeClientMeta('r1', data, output)
  expect(path).toMatch(/^\/client-meta-v1\/r1\/[0-9a-f]{12}\/meta\.json$/)
  expect(JSON.parse(readFileSync(join(output, path), 'utf8'))).toEqual({ release: 'r1', schema: 1, manifest: 'index.json' })
})

test('numbered sections are labeled by their miles along the trail', () => {
  // About 0.0145 degrees of longitude per mile at 38° N.
  const mile = 1609.344 / (111320 * Math.cos((38 * Math.PI) / 180))
  const trail: Point[][] = [[[0, 38], [4 * mile, 38]]]
  const stretch: Point[][] = [[[2.1 * mile, 38.0001], [2.8 * mile, 37.9999]]]
  const [from, to] = stretchMiles(trail, stretch)!
  expect([from, to].map((m) => m.toFixed(1))).toEqual(['2.1', '2.8'])
  expect(stretchLabel('Section 11', trail, stretch)).toBe('Miles 2.1–2.8')
  expect(stretchLabel('Shared approach', trail, stretch)).toBe('Shared approach')
  expect(stretchLabel('Section 3', undefined, stretch)).toBe('0.7-mile stretch')
})

test('miles are measured only along one continuous path', () => {
  const mile = 1609.344 / (111320 * Math.cos((38 * Math.PI) / 180))
  // The second line is stored backward; the lines still join into one path from the first line's start.
  const chain: Point[][] = [[[0, 38], [2 * mile, 38]], [[4 * mile, 38], [2 * mile, 38]]]
  expect(singlePath(chain)?.length).toBe(3)
  const stretch: Point[][] = [[[2.5 * mile, 38], [3 * mile, 38]]]
  expect(stretchLabel('Section 2', chain, stretch)).toBe('Miles 2.5–3.0')
  // A branch: a spur leaves the middle of the main line, so miles would repeat across branches.
  const branched: Point[][] = [[[0, 38], [4 * mile, 38]], [[2 * mile, 38], [2 * mile, 38 + mile]]]
  expect(singlePath(branched)).toBeUndefined()
  expect(stretchLabel('Section 2', branched, stretch)).toBe('0.5-mile stretch')
})

test('featured picks lead with hike names, not roads, routes or pieces', () => {
  expect(['Edgewood Trail', 'Mist Trail', 'Art Smith Trail', 'Tomales Point Trail'].every(hikeName)).toBe(true)
  for (const name of ['HikANation Historical Route', 'Pole Road', 'Salt Point Forest Loop Trail Route',
    'Crosstown Trail - Section 4', 'ADT - Seg 8', '1.38 route'])
    expect(hikeName(name)).toBe(false)
})
