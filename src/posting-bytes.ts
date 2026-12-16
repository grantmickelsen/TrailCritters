import { rangedUrl } from './byte-range'

const maxPackBytes = 8 * 1024 ** 2
const known = new Map<string, ArrayBuffer | null>()
const pending = new Map<string, Promise<ArrayBuffer | null>>()

function remember(url: string, data: ArrayBuffer | null) {
  known.delete(url)
  known.set(url, data)
  if (known.size > 4) known.delete(known.keys().next().value!)
}

function slice(data: ArrayBuffer, offset: number, length: number) {
  if (offset + length > data.byteLength) throw Error('Incomplete posting range')
  return data.slice(offset, offset + length)
}

// Set once the /r/ byte-range path fails, so later packs go straight to the plain path.
let rangeless = false

async function request(url: string, offset: number, length: number) {
  const headers = { Range: `bytes=${offset}-${offset + length - 1}` }
  const ranged = rangeless ? undefined : rangedUrl(url)
  if (ranged) {
    const response = await fetch(ranged, { headers }).catch(() => undefined)
    if (response?.status === 206) {
      const data = await response.arrayBuffer()
      if (data.byteLength === length) return { bytes: data, whole: null }
    } else void response?.body?.cancel()
    rangeless = true
  }
  const response = await fetch(url, { headers })
  if (!response.ok) throw Error('Posting download failed')
  if (Number(response.headers.get('Content-Length')) > maxPackBytes) {
    void response.body?.cancel()
    throw Error('Oversize posting pack')
  }
  const data = await response.arrayBuffer()
  if (response.status === 206) {
    if (data.byteLength !== length) throw Error('Incomplete posting range')
    return { bytes: data, whole: null }
  }
  if (data.byteLength > maxPackBytes) throw Error('Oversize posting pack')
  return { bytes: slice(data, offset, length), whole: data }
}

export async function postingBytes(url: string, offset: number, length: number) {
  if (offset < 0 || length < 1 || offset + length > maxPackBytes) throw Error('Invalid posting range')
  const cached = known.get(url)
  if (cached) {
    remember(url, cached)
    return slice(cached, offset, length)
  }

  const probe = pending.get(url)
  if (probe) {
    const whole = await probe
    if (whole) return slice(whole, offset, length)
  }

  // Pages can ignore Range and send the whole pack. Let the first request determine
  // that before fetching more ranges of the same file.
  const download = request(url, offset, length)
  if (cached === undefined && !probe) {
    const shared = download.then(({ whole }) => {
      remember(url, whole)
      return whole
    }).finally(() => pending.delete(url))
    pending.set(url, shared)
    // The initiating caller awaits download even if nobody else needs the probe.
    void shared.catch(() => {})
  }
  const { bytes, whole } = await download
  if (whole && known.get(url) !== whole) remember(url, whole)
  return bytes
}
