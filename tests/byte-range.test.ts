import { expect, test } from 'vitest'
import { parseRange, rangedUrl, readRange, serveRange } from '../src/byte-range'

const origin = 'https://trailcritters.pages.dev'
const archive = Uint8Array.from({ length: 1000 }, (_, i) => i % 251)

/** An asset store that streams the archive in uneven chunks, like the Pages asset binding. */
function assets(body = archive, type = 'application/octet-stream') {
  const requested: string[] = []
  const fetchAsset = async (url: string) => {
    requested.push(url)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < body.length; i += 97) controller.enqueue(body.slice(i, i + 97))
        controller.close()
      },
    })
    return new Response(stream, { headers: { 'Content-Type': type, 'Content-Length': String(body.length) } })
  }
  return { fetchAsset, requested }
}

test('only tile archives and posting packs of a release get a ranged address', () => {
  expect(rangedUrl('/data/ca-2026-12-19e5eea98fe4/trails-3.pmtiles', origin))
    .toBe(origin + '/r/data/ca-2026-12-19e5eea98fe4/trails-3.pmtiles')
  expect(rangedUrl(origin + '/data/ca-1/posting-pack-17.bin', origin)).toBe(origin + '/r/data/ca-1/posting-pack-17.bin')
  expect(rangedUrl('/topo-v1/0123456789ab/dem-3.pmtiles', origin)).toBe(origin + '/r/topo-v1/0123456789ab/dem-3.pmtiles')
  for (const url of ['/data/ca-1/meta.json', '/topo-v1/0123456789ab/topo.json', '/topo-v1/latest/dem-3.pmtiles', '/data/ca-1/photo-1.webp', '/whole.bin', 'https://example.com/data/ca-1/trails-0.pmtiles'])
    expect(rangedUrl(url, origin)).toBeUndefined()
})

test('ranges are single, closed and bounded', () => {
  expect(parseRange('bytes=0-16383')).toEqual([0, 16383])
  for (const header of [null, 'bytes=5-', 'bytes=-5', 'bytes=9-3', 'bytes=0-1,4-5', 'bytes=0-99999999'])
    expect(parseRange(header)).toBeUndefined()
})

test('a range across chunk boundaries reads exactly those bytes', async () => {
  const { fetchAsset } = assets()
  const stream = (await fetchAsset('x')).body!
  expect(await readRange(stream, 90, 300)).toEqual(archive.slice(90, 301))
})

test('the function answers a range with 206 and only the requested bytes', async () => {
  const { fetchAsset, requested } = assets()
  const response = await serveRange(new Request(origin + '/r/data/ca-1/trails-0.pmtiles',
    { headers: { Range: 'bytes=100-199' } }), fetchAsset)
  expect(requested).toEqual([origin + '/data/ca-1/trails-0.pmtiles'])
  expect(response.status).toBe(206)
  expect(response.headers.get('Content-Range')).toBe('bytes 100-199/1000')
  expect(response.headers.get('Cache-Control')).toContain('immutable')
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(archive.slice(100, 200))
})

test('a range past the end is clipped, and one beyond it is refused', async () => {
  const clipped = await serveRange(new Request(origin + '/r/data/ca-1/posting-pack-2.bin',
    { headers: { Range: 'bytes=990-1500' } }), assets().fetchAsset)
  expect(clipped.status).toBe(206)
  expect(new Uint8Array(await clipped.arrayBuffer())).toEqual(archive.slice(990))
  const beyond = await serveRange(new Request(origin + '/r/data/ca-1/posting-pack-2.bin',
    { headers: { Range: 'bytes=1000-1001' } }), assets().fetchAsset)
  expect(beyond.status).toBe(416)
})

test('other paths and missing files are not found', async () => {
  expect((await serveRange(new Request(origin + '/r/data/ca-1/meta.json'), assets().fetchAsset)).status).toBe(404)
  const shell = assets(new TextEncoder().encode('<!doctype html>'), 'text/html; charset=utf-8')
  expect((await serveRange(new Request(origin + '/r/data/ca-1/trails-9.pmtiles',
    { headers: { Range: 'bytes=0-9' } }), shell.fetchAsset)).status).toBe(404)
})
