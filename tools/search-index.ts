import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { searchBucket } from '../src/search-bucket'

export function writeSearchIndex(release: string, data = 'public/data', output = 'dist') {
  const source = join(data, release)
  const meta = JSON.parse(readFileSync(join(source, 'meta.json'), 'utf8'))
  const index = JSON.parse(readFileSync(join(source, meta.manifest), 'utf8'))
  if (index.search.length < 8) return
  const buckets = Array.from({ length: 64 }, () => new Map<string, string[]>())
  for (const { path } of index.search) {
    const terms = new Set<string>()
    for (const item of JSON.parse(readFileSync(join(source, path), 'utf8'))) {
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
