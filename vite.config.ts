import { defineConfig } from 'vitest/config'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { writeSearchIndex } from './tools/search-index'
import { buildPlaceIndex, placeKeys } from './tools/place-index'
import { placeSearchPath } from './src/place-search'
import { writeTrailGuides } from './tools/trail-guides'
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dataDir = process.env.TRAILCRITTERS_DATA_DIR ?? 'public/data'
const terrainDir = process.env.TRAILCRITTERS_TERRAIN_DIR ?? 'public/terrain'
const catalogs = ['current.json', 'baseline.json']
if (process.env.TRAILCRITTERS_OVERTURE_PREVIEW === '1') catalogs.push('overture.json')

export default defineConfig({
  plugins: [
    svelte(),
    {
      name: 'offline-shell',
      configureServer(server) {
        const indexes = new Map<string, Buffer>()
        server.middlewares.use(placeSearchPath.slice(0, -1), (request, response, next) => {
          const release = /^\/([a-z0-9-]+)\.bin$/.exec(request.url ?? '')?.[1]
          if (request.method !== 'GET' || !release) return next()
          if (release === 'places') {
            response.setHeader('Content-Type', 'application/octet-stream')
            response.end(placeKeys)
            return
          }
          const listed = catalogs.some((name) => {
            const pointer = join(dataDir, name)
            return existsSync(pointer) && JSON.parse(readFileSync(pointer, 'utf8')).release === release
          })
          if (!listed) return next()
          let index = indexes.get(release)
          if (!index) {
            index = buildPlaceIndex(release, dataDir)
            indexes.set(release, index)
          }
          response.setHeader('Content-Type', 'application/octet-stream')
          response.end(index)
        })
      },
      transformIndexHtml(html) {
        const pointer = JSON.parse(readFileSync(join(dataDir, 'current.json'), 'utf8'))
        const base = '/data/' + pointer.release + '/'
        const tags = ['/data/current.json', base + 'meta.json', base + 'aliases.json'].map((href) => ({
          tag: 'link',
          attrs: { rel: 'preload', href, as: 'fetch', crossorigin: 'anonymous' },
        }))
        return { html, tags }
      },
      writeBundle(options, bundle) {
        const target = options.dir ?? 'dist'
        // Unpublished builds and prior snapshots can coexist locally with a pinned session.
        for (const path of readdirSync('public')) {
          if (path !== 'data' && path !== 'terrain') cpSync(join('public', path), join(target, path), { recursive: true })
        }
        if (process.env.VITE_TRAILCRITTERS_THUMBNAIL_PILOT === '1') {
          cpSync('src/thumbnail-pilot', join(target, 'art', 'thumbnail-pilot'), { recursive: true })
        }
        const placeDir = join(target, placeSearchPath.slice(1))
        mkdirSync(placeDir, { recursive: true })
        writeFileSync(join(placeDir, 'places.bin'), placeKeys)
        for (const name of catalogs) {
          const pointer = join(dataDir, name)
          if (!existsSync(pointer)) continue
          const contents = readFileSync(pointer, 'utf8')
          const {release} = JSON.parse(contents)
          if (!/^[a-z0-9-]+$/.test(release)) throw Error('Invalid release path')
          cpSync(join(dataDir, release), join(target, 'data', release), { recursive: true })
          const terrain = join(terrainDir, release)
          if (existsSync(terrain)) cpSync(terrain, join(target, 'terrain', release), { recursive: true })
          const searchLookup = writeSearchIndex(release, dataDir, target)
          writeFileSync(join(placeDir, release + '.bin'), buildPlaceIndex(release, dataDir))
          const files = readdirSync(target, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length
          // Leave space for the pointer and service worker written below.
          const guides = writeTrailGuides(release, dataDir, target, 18000 - files - 2)
          writeFileSync(join(target, 'data', name), JSON.stringify({ ...JSON.parse(contents), searchLookup, ...guides }))
        }
        const assets = Object.keys(bundle).filter((p) => p.startsWith('assets/')).map((p) => '/' + p)
        const art = ['valley', 'guide', 'parks', 'day', 'night', 'day-overview', 'night-overview']
        const shell = [
          '/',
          ...assets.filter((p) => !p.endsWith('.woff2') || /-latin(?:-ext)?-/.test(p)),
          '/art/valley.webp',
          '/art/guide.webp',
          '/art/parks.webp',
        ]
        const serviceWorker = readFileSync('src/sw.js', 'utf8')
        const version = createHash('sha256')
          .update(serviceWorker)
          .update(readFileSync(join(target, 'index.html')))
          .update(JSON.stringify(assets))
        for (const name of art) version.update(readFileSync(join(target, 'art', name + '.webp')))
        const app = Object.values(bundle).filter(
          (c) => c.type === 'chunk' && !c.fileName.startsWith('assets/maplibre-'),
        )
        console.log(
          'Application JS, including deferred chunks (gzip)',
          app.reduce((n, c) => n + (c.type === 'chunk' ? gzipSync(c.code).length : 0), 0),
        )
        writeFileSync(
          join(target, 'sw.js'),
          serviceWorker
            .replace('/*SHELL*/[]', JSON.stringify(shell))
            .replace('/*VERSION*/""', JSON.stringify('tc-' + version.digest('hex').slice(0, 16))),
        )
      },
    },
  ],
  build: {
    copyPublicDir: false,
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (id.includes('/maplibre-gl/')) return 'maplibre'
        },
      },
    },
  },
  test: { include: ['tests/*.test.ts'] },
})
