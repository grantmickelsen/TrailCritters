import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { searchBucket } from '../src/search-bucket'
import { fold } from '../src/model'
import { speciesNamesPath, type NameFix } from '../src/species-names'

type Item = { id: string; kind: string; name: string; terms: string[] }

export function writeSearchIndex(release: string, data = 'public/data', output = 'dist', fixes = new Map<string, NameFix>()) {
  const source = join(data, release)
  const meta = JSON.parse(readFileSync(join(source, 'meta.json'), 'utf8'))
  const index = JSON.parse(readFileSync(join(source, meta.manifest), 'utf8'))
  if (index.search.length < 8) return
  const buckets = Array.from({ length: 64 }, () => new Map<string, string[]>())
  for (const file of index.search as { path: string }[]) {
    let path = file.path
    let items: Item[] = JSON.parse(readFileSync(join(source, path), 'utf8'))
    if (items.some((item) => item.kind === 'species' && fixes.has(item.id))) {
      // Release files are checked against their hashes, so corrected names go in a copy.
      items = items.map((item) => {
        const fix = item.kind === 'species' ? fixes.get(item.id) : undefined
        if (!fix) return item
        const terms = new Set([...item.terms, ...[fix.name, fix.scientific, ...fix.aliases].map(fold)])
        return { ...item, name: fix.name, terms: [...terms].filter(Boolean).sort() }
      })
      path = speciesNamesPath(release) + '/' + path
      mkdirSync(join(output, speciesNamesPath(release).slice(1)), { recursive: true })
      writeFileSync(join(output, path.slice(1)), JSON.stringify(items))
    }
    const terms = new Set<string>()
    for (const item of items) {
      for (const term of item.terms) {
        for (let length = 1; length <= 4; length++) {
          for (let i = 0; i + length <= term.length; i++) terms.add(term.slice(i, i + length))
        }
      }
    }
    for (const term of terms) {
      const bucket = buckets[searchBucket(term)]
      if (!bucket.has(term)) bucket.set(term, [])
      bucket.get(term)!.push(path)
    }
  }
  const dir = '/search-v1/' + release
  const target = join(output, 'search-v1', release)
  mkdirSync(target, { recursive: true })
  for (const [i, bucket] of buckets.entries()) {
    writeFileSync(join(target, i + '.json'), JSON.stringify(Object.fromEntries(bucket)))
  }
  return dir
}
