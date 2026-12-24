import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'
import { localMedia } from '../src/app-helpers'
import { taxon } from '../src/data'
import type { Meta, Species } from '../src/model'
import { loadSpeciesPhotos, writeSpeciesPhotos } from '../tools/species-photos'

const dirs: string[] = []
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), 'tc-photos-'))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  vi.unstubAllGlobals()
})

const old = { url: '/data/r1/photo-7.webp', creator: 'Old', license: 'CC0 1.0', licenseUrl: 'l', source: 's', modification: 'm' }
const bear = { id: '7', name: 'Black Bear', scientific: 'Ursus americanus', group: 'Mammals', media: old }
const lion = { ...bear, id: '8', name: 'Mountain Lion', scientific: 'Puma concolor' }

function setup(meta: object = {}) {
  const data = scratch()
  const photos = scratch()
  mkdirSync(join(data, 'r1'))
  writeFileSync(join(data, 'r1', 'meta.json'), JSON.stringify({ manifest: 'index.json', ...meta }))
  writeFileSync(join(data, 'r1', 'index.json'), JSON.stringify({ species: { 7: 'species-0.json', 8: 'species-0.json' } }))
  writeFileSync(join(data, 'r1', 'species-0.json'), JSON.stringify({ 7: bear, 8: lion }))
  const credit = { creator: 'New', license: 'CC BY 4.0', licenseUrl: 'l', source: 's', modification: 'm' }
  const hash = createHash('sha256').update('picture').digest('hex')
  writeFileSync(join(photos, 'photo-7.webp'), 'picture')
  // Species 8 was reviewed under another name, so its photo may show another animal.
  writeFileSync(join(photos, 'photos.json'), JSON.stringify({
    7: { ...credit, scientific: 'Ursus americanus', crop: [0, 0, 1], hash }, 8: { ...credit, scientific: 'Felis concolor', crop: [0, 0, 1], hash },
  }))
  return { data, photos }
}

test('reviewed photos replace the release photo, and unreviewed release photos disappear', async () => {
  const { data, photos } = setup()
  const reviewed = loadSpeciesPhotos('r1', data, photos)!
  expect([...reviewed.photos.keys()]).toEqual(['7'])
  // stage.py accepts only the published credit fields.
  expect(Object.keys(reviewed.photos.get('7')!).sort()).toEqual(['creator', 'license', 'licenseUrl', 'modification', 'source'])
  const output = scratch()
  const path = writeSpeciesPhotos(reviewed, output)
  expect(readdirSync(join(output, path)).filter((name) => name.endsWith('.webp'))).toEqual(['photo-7.webp'])
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    new Response(readFileSync(join(url.startsWith('/data/') ? join(data, url.slice(6)) : join(output, url)), 'utf8'))))
  const meta = { release: 'r1', manifest: 'index.json', speciesPhotos: path } as Meta
  const shown = localMedia((await taxon(meta, '7')) as Species)
  expect(shown).toMatchObject({ url: path + '/photo-7.webp', creator: 'New' })
  expect((await taxon(meta, '8'))?.media).toBeNull()
  expect((await taxon({ ...meta, speciesPhotos: undefined }, '8'))?.media).toEqual(old)
})

test('a changed photo file fails the build, and samples keep their own photos', () => {
  const { data, photos } = setup()
  writeFileSync(join(photos, 'photo-7.webp'), 'something else')
  expect(() => loadSpeciesPhotos('r1', data, photos)).toThrow(/checksum/)
  expect(loadSpeciesPhotos('r1', setup({ sample: true }).data, photos)).toBeUndefined()
})
