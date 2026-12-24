// Cloudflare Pages ignores Range on static files and sends them whole. Trail
// and terrain tile archives (3–4 MB) and species posting packs (8 MB) are read a few
// kilobytes at a time, so they are also served under /r/ by a Pages Function
// (functions/r/[[path]].ts) that answers with just the requested bytes. The
// client falls back to the plain path, whole file, if /r/ is unavailable.

/** A ranged request path, capturing the release or terrain asset it reads. */
export const rangedPath = new RegExp('^/r(/data/[a-z0-9-]+/(?:trails-\\d+\\.pmtiles|posting-pack-\\d+\\.bin)'
  + '|/topo-v1/[0-9a-f]{12}/(?:dem|contours)-\\d+\\.pmtiles)$')
/** Ranges are small; refuse anything larger than a whole posting pack. */
const maxRange = 8 * 1024 ** 2
const immutable = 'public, max-age=31536000, immutable'

/** The /r/ address for a release asset that supports ranges, or undefined. */
export function rangedUrl(url: string, origin = globalThis.location?.origin ?? 'http://localhost') {
  const parsed = new URL(url, origin)
  if (parsed.origin !== new URL(origin).origin || !rangedPath.test('/r' + parsed.pathname)) return undefined
  parsed.pathname = '/r' + parsed.pathname
  return parsed.href
}

/** A single closed byte range, `bytes=start-end`. Open and multiple ranges are not used. */
export function parseRange(header: string | null): [number, number] | undefined {
  const match = /^bytes=(\d{1,15})-(\d{1,15})$/.exec(header ?? '')
  if (!match) return undefined
  const start = Number(match[1]), end = Number(match[2])
  return end >= start && end - start < maxRange ? [start, end] : undefined
}

/** Reads bytes start..end (inclusive) from a stream and stops reading there. */
export async function readRange(body: ReadableStream<Uint8Array>, start: number, end: number) {
  const out = new Uint8Array(end - start + 1)
  const reader = body.getReader()
  let seen = 0, filled = 0
  try {
    while (filled < out.length) {
      const { done, value } = await reader.read()
      if (done) break
      const from = Math.max(0, start - seen), to = Math.min(value.length, end + 1 - seen)
      if (to > from) {
        out.set(value.subarray(from, to), filled)
        filled += to - from
      }
      seen += value.length
    }
  } finally {
    void reader.cancel().catch(() => {})
  }
  return filled === out.length ? out : undefined
}

/** The Pages Function's response to a GET under /r/. */
export async function serveRange(request: Request, fetchAsset: (url: string) => Promise<Response>) {
  const url = new URL(request.url)
  const path = rangedPath.exec(url.pathname)?.[1]
  if (!path) return new Response('Not found', { status: 404 })
  const asset = await fetchAsset(new URL(path, url).href)
  // Pages answers a missing file with the app shell, so HTML means not found.
  if (!asset.ok || !asset.body || asset.headers.get('Content-Type')?.includes('text/html')) {
    void asset.body?.cancel()
    return new Response('Not found', { status: 404 })
  }
  const size = Number(asset.headers.get('Content-Length')) || undefined
  const headers = { 'Content-Type': 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': immutable }
  const range = parseRange(request.headers.get('Range'))
  if (!range) {
    return new Response(asset.body, { headers: size ? { ...headers, 'Content-Length': String(size) } : headers })
  }
  const start = range[0]
  const end = size === undefined ? range[1] : Math.min(range[1], size - 1)
  const bytes = start <= end ? await readRange(asset.body, start, end) : undefined
  if (!bytes) {
    void asset.body.cancel().catch(() => {})
    return new Response('Range not satisfiable', { status: 416, headers: { 'Content-Range': `bytes */${size ?? '*'}` } })
  }
  return new Response(bytes, {
    status: 206,
    headers: { ...headers, 'Content-Length': String(bytes.length), 'Content-Range': `bytes ${start}-${end}/${size ?? '*'}` },
  })
}
