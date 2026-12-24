import type { Grid } from '../terrain-data'
import type { Guide, ReportArea } from '../model'
import type { Network } from './cues'
import type { Hike } from './tracker'

// Hikes, their photos and downloaded trails. A database of its own, so adding
// it can't be blocked by an older tab that holds the field guide's open.

/** Everything On Trail mode needs with no connection. */
export type Pack = {
  id: string
  savedAt: number
  bytes: number
  guide: Guide
  /** The field guide's cutoff doubles as its age; the terrain is absent for trails without a pack. */
  terrain: Record<string, Grid>
  areas: ReportArea[]
  network?: Network
  /** Basemap files in the map cache, by key. */
  files: string[]
  /** The largest basemap zoom saved, below 14 for very long trails, or 0 without a map. */
  zoom: number
}
/** Bytes rather than a Blob, which Safari can refuse to store. */
export type Photo = { id: string; hikeId: string; type: string; image: ArrayBuffer }

let database: Promise<IDBDatabase> | undefined
function open() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('trailcritters-hikes', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('hikes', { keyPath: 'id' })
      request.result.createObjectStore('photos', { keyPath: 'id' }).createIndex('hikeId', 'hikeId')
      request.result.createObjectStore('packs', { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => {
      database = undefined
      reject(request.error)
    }
  }))
}
async function run<T>(names: string[], mode: IDBTransactionMode, action: (tx: IDBTransaction) => IDBRequest<T> | void) {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(names, mode)
    const request = action(tx)
    tx.oncomplete = () => resolve(request?.result as T)
    tx.onabort = tx.onerror = () => reject(tx.error)
  })
}

export const saveHike = (hike: Hike) => run(['hikes'], 'readwrite', (tx) => { tx.objectStore('hikes').put(hike) })
export const allHikes = async () =>
  (await run<Hike[]>(['hikes'], 'readonly', (tx) => tx.objectStore('hikes').getAll())).sort((a, b) => b.startedAt - a.startedAt)
/** The hike that was still going when the app last closed, if any. */
export const unfinishedHike = async () => (await allHikes()).find((hike) => hike.status !== 'done')
export const deleteHike = (id: string) => run(['hikes', 'photos'], 'readwrite', (tx) => {
  tx.objectStore('hikes').delete(id)
  const keys = tx.objectStore('photos').index('hikeId').getAllKeys(id)
  keys.onsuccess = () => keys.result.forEach((key) => tx.objectStore('photos').delete(key))
})
export const savePhoto = (photo: Photo) => run(['photos'], 'readwrite', (tx) => { tx.objectStore('photos').put(photo) })
export const hikePhotos = (hikeId: string) =>
  run<Photo[]>(['photos'], 'readonly', (tx) => tx.objectStore('photos').index('hikeId').getAll(hikeId))
export const savePack = (pack: Pack) => run(['packs'], 'readwrite', (tx) => { tx.objectStore('packs').put(pack) })
export const getPack = (id: string) =>
  run<Pack | undefined>(['packs'], 'readonly', (tx) => tx.objectStore('packs').get(id))
export const allPacks = () => run<Pack[]>(['packs'], 'readonly', (tx) => tx.objectStore('packs').getAll())
export const removePack = (id: string) => run(['packs'], 'readwrite', (tx) => { tx.objectStore('packs').delete(id) })
