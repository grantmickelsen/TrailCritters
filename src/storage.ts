import type { Aliases, Guide } from './model'
export type Entry = {
  trailId: string
  speciesId: string
  localDate: string
  trailName: string
  speciesName: string
}
export type Saved = Guide & { id: string; opened: number }
const key = (e: Entry) => [e.trailId, e.speciesId, e.localDate]
let database: Promise<IDBDatabase> | undefined
function open() {
  return (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('trailcritters', 1)
    req.onupgradeneeded = () => {
      req.result.createObjectStore('entries', { keyPath: ['trailId', 'speciesId', 'localDate'] })
      req.result.createObjectStore('guides', { keyPath: 'id' }).createIndex('opened', 'opened')
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
}
async function transaction<T>(
  name: string,
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore, done: (result: T) => void) => void,
) {
  const db = await open()
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(name, mode)
    let result: T
    tx.oncomplete = () => resolve(result)
    tx.onabort = () => reject(tx.error)
    try {
      action(tx.objectStore(name), (value) => (result = value))
    } catch (error) {
      tx.abort()
      reject(error)
    }
  })
}
function all<T>(name: string) {
  return transaction<T[]>(name, 'readonly', (store, done) => {
    const req = store.getAll()
    req.onsuccess = () => done(req.result)
  })
}
export const life = () => all<Entry>('entries')
export const saved = async () => (await all<Saved>('guides')).sort((a, b) => b.opened - a.opened)
export const clearSavedGuides = () =>
  transaction('guides', 'readwrite', (store) => store.clear())
export const remove = (entry: Entry) =>
  transaction('entries', 'readwrite', (store) => store.delete(key(entry)))
export const remember = (g: Guide) =>
  transaction('guides', 'readwrite', (store) => {
    store.put({ ...g, id: g.trail.id, opened: Date.now() })
    const req = store.index('opened').getAllKeys()
    req.onsuccess = () => req.result.slice(0, -20).forEach((k) => store.delete(k))
  })
export async function merge(entries: Entry[]) {
  const write = () =>
    transaction<number>('entries', 'readwrite', (store, done) => {
      let added = 0
      done(0)
      for (const e of entries) {
        const req = store.add(e)
        req.onsuccess = () => done(++added)
        req.onerror = (event) => {
          if (req.error?.name === 'ConstraintError') {
            event.preventDefault()
            event.stopPropagation()
          }
        }
      }
    })
  try {
    return await write()
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== 'QuotaExceededError') throw error
    await transaction('guides', 'readwrite', (store) => store.clear())
    return write()
  }
}
export function validate(data: any, aliases: Aliases): Entry[] {
  if (
    data?.format !== 'trailcritters-life-list' ||
    data.version !== 1 ||
    !Array.isArray(data.entries) ||
    typeof data.exportedAt !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/.test(data.exportedAt) ||
    !Number.isFinite(Date.parse(data.exportedAt)) ||
    new Date(data.exportedAt).toISOString().slice(0, 19) !== data.exportedAt.slice(0, 19)
  )
    throw Error('Invalid life list file or version.')
  const invalid: number[] = []
  const entries = data.entries.map((e: Entry, i: number) => {
    if (
      !e ||
      !['trailId', 'speciesId', 'trailName', 'speciesName', 'localDate'].every((k) => {
        const value = e[k as keyof Entry]
        return typeof value === 'string' && value.trim() && value.length <= 256
      }) ||
      !/^\d{4}-\d\d-\d\d$/.test(e.localDate) ||
      e.localDate.startsWith('0000-') ||
      !Number.isFinite(Date.parse(e.localDate)) ||
      new Date(e.localDate).toISOString().slice(0, 10) !== e.localDate
    ) {
      invalid.push(i)
      return
    }
    const { trailId, speciesId, trailName, speciesName, localDate } = e
    return {
      trailName,
      speciesName,
      localDate,
      trailId: Object.hasOwn(aliases.trail, trailId) ? aliases.trail[trailId] : trailId,
      speciesId: Object.hasOwn(aliases.species, speciesId) ? aliases.species[speciesId] : speciesId,
    }
  })
  if (invalid.length) throw Error('Invalid row indices ' + invalid.slice(0, 20).join(', ') + '.')
  return entries
}
export function download(entries: Entry[]) {
  const data = {
    format: 'trailcritters-life-list',
    version: 1,
    exportedAt: new Date().toISOString(),
    entries,
  }
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json;charset=utf-8' }),
  )
  const link = document.createElement('a')
  link.href = url
  link.download = 'trailcritters-life-list.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}
