import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import {
  contextBucket,
  contextBuckets,
  contextFlags,
  type AreaContext,
  type ContextBucket,
  type Facility,
} from '../src/context'

export const contextPath = '/trail-context-v1/'
export type TrailContextSource = {
  format: string
  release: string
  areas: AreaContext[]
  trails: Record<string, { a?: number; x?: Facility[] }>
}

/** The committed Overture context for a release, written by tools/overture/context.py. */
export function readContext(release: string, folder = 'context'): TrailContextSource | undefined {
  const path = join(folder, release + '.json.gz')
  if (!existsSync(path)) return
  const data: TrailContextSource = JSON.parse(gunzipSync(readFileSync(path)).toString('utf8'))
  if (data.format !== 'trailcritters-trail-context-v1' || data.release !== release) {
    throw Error('Overture context does not match release ' + release)
  }
  return data
}

export function contextFacilities(data: TrailContextSource | undefined) {
  const facilities: Record<string, Facility[]> = {}
  for (const [id, { x }] of Object.entries(data?.trails ?? {})) if (x?.length) facilities[id] = x
  return facilities
}

/**
 * Lists read one shared area table and a small bucket per trail for its area
 * and icons. Facility detail normally travels in the trail guide bundles; with
 * `detail` set, it is written to buckets of its own instead.
 */
export function writeTrailContext(data: TrailContextSource | undefined, output: string, detail = false) {
  if (!data) return undefined
  const buckets = Array.from({ length: contextBuckets }, (): ContextBucket => ({}))
  const details = Array.from({ length: contextBuckets }, () => ({}) as Record<string, Facility[]>)
  for (const [id, { a, x }] of Object.entries(data.trails)) {
    const b = contextBucket(id)
    const flags = contextFlags(x ?? [])
    if (a !== undefined || flags) buckets[b][id] = [a ?? -1, flags]
    if (x?.length) details[b][id] = x
  }
  const dir = contextPath + data.release
  const target = join(output, dir.slice(1))
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, 'areas.json'), JSON.stringify(data.areas))
  buckets.forEach((bucket, i) => writeFileSync(join(target, i + '.json'), JSON.stringify(bucket)))
  if (detail) details.forEach((part, i) => writeFileSync(join(target, 'detail-' + i + '.json'), JSON.stringify(part)))
  console.log('Overture trail context', Object.keys(data.trails).length, 'trails,', data.areas.length, 'areas',
    detail ? 'with separate facility detail' : 'with facilities in the guide bundles')
  return dir
}
