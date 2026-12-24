import { PMTiles } from 'pmtiles'
import { rangedUrl } from './byte-range'

/**
 * A tile archive read a few kilobytes at a time through the /r/ byte-range
 * path. A host without it gets the archive once, whole.
 */
export function rangedArchive(url: string) {
  let ranged = rangedUrl(url)
  let whole: ArrayBuffer | undefined
  return new PMTiles({
    getKey: () => url,
    async getBytes(offset, length, signal) {
      const headers = { Range: 'bytes=' + offset + '-' + (offset + length - 1) }
      if (!whole && ranged) {
        const r = await fetch(ranged, { signal, headers }).catch((error) => {
          if (signal?.aborted) throw error
        })
        if (r?.status === 206) return { data: await r.arrayBuffer() }
        void r?.body?.cancel()
        ranged = undefined
      }
      if (!whole) {
        const r = await fetch(url, { signal, headers })
        if (!r.ok) throw Error('Archive unavailable')
        if (r.status === 206) return { data: await r.arrayBuffer() }
        whole = await r.arrayBuffer()
      }
      return { data: whole.slice(offset, offset + length) }
    },
  })
}
