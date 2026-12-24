import { defineConfig } from 'vitest/config'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { clientMetaFile, writeClientMeta, writeManifestParts, writeSearchIndex } from './tools/release-index'
import { buildPlaceIndex, placeKeys, zipCenters } from './tools/place-index'
import { placeSearchPath, zipCentersAsset } from './src/place-search'
import { writeTrailGuides } from './tools/trail-guides'
import { loadNameFixes, writeNameFixes } from './tools/species-names'
import { loadSpeciesPhotos, writeSpeciesPhotos } from './tools/species-photos'
import { readPinCritters } from './tools/pin-critters'
import { writeTrailFragments } from './tools/trail-fragments'
import {
  contextFacilities, contextPath, featuredCandidate, featuredTrails, readContext, writeTrailContext,
  type FeaturedCandidate,
} from './tools/trail-context'
import { contextBuckets } from './src/context'
import { discoverHikes } from './tools/discover'
import { cpSync, existsSync, mkdirSync, readdirSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dataDir = process.env.TRAILCRITTERS_DATA_DIR ?? 'public/data'
const terrainDir = process.env.TRAILCRITTERS_TERRAIN_DIR ?? 'public/terrain'
// Statewide elevation and contour tiles from tools/topo.py. Optional: without them the map uses the relief image.
const topoDir = process.env.TRAILCRITTERS_TOPO_DIR ?? 'public/topo'
const topoVersion = existsSync(join(topoDir, 'version.txt')) ? readFileSync(join(topoDir, 'version.txt'), 'utf8').trim() : undefined
if (topoVersion && !/^[0-9a-f]{12}$/.test(topoVersion)) throw Error('Invalid terrain version')
const topo = topoVersion && '/topo-v1/' + topoVersion
const catalogs = ['current.json', 'baseline.json']
const placeAssets = new Map([['places', placeKeys], [zipCentersAsset, zipCenters]])
if (process.env.TRAILCRITTERS_OVERTURE_PREVIEW === '1') catalogs.push('overture.json')

// In production a Pages Function serves /r/ byte ranges (src/byte-range.ts).
// Vite's static server honors Range itself, so locally /r/ just drops its prefix.
function servePlainRanges(request: { url?: string }, _response: unknown, next: () => void) {
  if (request.url && /^\/r\/(?:data|topo-v1)\//.test(request.url)) request.url = request.url.slice(2)
  next()
}

export default defineConfig({
  plugins: [
    svelte(),
    {
      name: 'offline-shell',
      configurePreviewServer(server) {
        server.middlewares.use(servePlainRanges)
      },
      configureServer(server) {
        server.middlewares.use(servePlainRanges)
        const indexes = new Map<string, Buffer>()
        // Serve Overture context in development the way the build writes it.
        const contexts = new Map<string, string | undefined>()
        const contextDir = (release: string) => {
          if (!contexts.has(release)) {
            // Development serves no guide bundles, so facility detail gets files of its own.
            contexts.set(release, writeTrailContext(readContext(release), '.work/dev-context', true))
          }
          return contexts.get(release)
        }
        server.middlewares.use('/data', (request, response, next) => {
          const name = /^\/([a-z]+\.json)(?:\?.*)?$/.exec(request.url ?? '')?.[1]
          if (request.method !== 'GET' || !name || !catalogs.includes(name) || !existsSync(join(dataDir, name))) return next()
          const pointer = JSON.parse(readFileSync(join(dataDir, name), 'utf8'))
          const trailContext = /^[a-z0-9-]+$/.test(pointer.release) ? contextDir(pointer.release) : undefined
          response.setHeader('Content-Type', 'application/json')
          response.end(JSON.stringify({ ...pointer, trailContext }))
        })
        server.middlewares.use(contextPath.slice(0, -1), (request, response, next) => {
          const match = /^\/([a-z0-9-]+)\/((?:(?:detail-)?\d+|areas)\.json)$/.exec(request.url ?? '')
          if (request.method !== 'GET' || !match || !contextDir(match[1])) return next()
          response.setHeader('Content-Type', 'application/json')
          response.end(readFileSync(join('.work/dev-context', contextPath.slice(1), match[1], match[2])))
        })
        server.middlewares.use(placeSearchPath.slice(0, -1), (request, response, next) => {
          const release = /^\/([a-z0-9-]+)\.bin$/.exec(request.url ?? '')?.[1]
          if (request.method !== 'GET' || !release) return next()
          const statewide = placeAssets.get(release)
          if (statewide) {
            response.setHeader('Content-Type', 'application/octet-stream')
            response.end(statewide)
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
      transformIndexHtml(html, context) {
        const pointer = JSON.parse(readFileSync(join(dataDir, 'current.json'), 'utf8'))
        const base = '/data/' + pointer.release + '/'
        // Builds preload the slim client copy of meta.json that bootstrap reads.
        const meta = context.server ? base + 'meta.json' : clientMetaFile(pointer.release, dataDir).path
        const tags = ['/data/current.json', meta].map((href) => ({
          tag: 'link',
          attrs: { rel: 'preload', href, as: 'fetch', crossorigin: 'anonymous' },
        }))
        return { html, tags }
      },
      writeBundle(options, bundle) {
        const target = options.dir ?? 'dist'
        // Unpublished builds and prior snapshots can coexist locally with a pinned session.
        for (const path of readdirSync('public')) {
          if (path !== 'data' && path !== 'terrain' && path !== 'topo') cpSync(join('public', path), join(target, path), { recursive: true })
        }
        if (topo) cpSync(topoDir, join(target, topo.slice(1)), { recursive: true })
        const placeDir = join(target, placeSearchPath.slice(1))
        mkdirSync(placeDir, { recursive: true })
        for (const [name, data] of placeAssets) writeFileSync(join(placeDir, name + '.bin'), data)
        for (const name of catalogs) {
          const pointer = join(dataDir, name)
          if (!existsSync(pointer)) continue
          const contents = readFileSync(pointer, 'utf8')
          const {release} = JSON.parse(contents)
          if (!/^[a-z0-9-]+$/.test(release)) throw Error('Invalid release path')
          const reviewed = loadSpeciesPhotos(release, dataDir)
          // Reviewed photos replace the release's own, so leave those out of the site.
          cpSync(join(dataDir, release), join(target, 'data', release), {
            recursive: true, filter: (path) => !reviewed || !/[\\/]photo-\d+\.webp$/.test(path),
          })
          const speciesPhotos = reviewed && writeSpeciesPhotos(reviewed, target)
          console.log('Reviewed species photos', reviewed?.photos.size ?? 0)
          const terrain = join(terrainDir, release)
          if (existsSync(terrain)) cpSync(terrain, join(target, 'terrain', release), { recursive: true })
          const fixes = loadNameFixes(release)
          const speciesNames = writeNameFixes(release, fixes, target)
          console.log('Species name corrections', fixes.size)
          const clientMeta = writeClientMeta(release, dataDir, target)
          const { manifestParts, manifestKinds } = writeManifestParts(release, dataDir, target)
          const count = () =>
            readdirSync(target, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).length
          const context = readContext(release)
          // Leave space for the pointer and service worker, the place index and
          // fragment buckets written below, and the Overture area files.
          // The discovery map has an index and at most one file for each 1° cell of the state.
          const reserved = 4 + 64 + 100 + (context ? contextBuckets + 1 : 0)
          const candidates: FeaturedCandidate[] = []
          const trailStats = new Map<string, { length_m: number; count: number }>()
          const facilities = contextFacilities(context)
          const discovery = discoverHikes()
          const { fragments, taxa, ...guides } = writeTrailGuides(release, dataDir, target, 18000 - count() - reserved,
            facilities, (trail) => {
              candidates.push(featuredCandidate(trail, facilities[trail.id]))
              discovery.visit(trail)
              trailStats.set(trail.id, { length_m: trail.length_m, count: trail.rows.length })
            }, fixes, reviewed)
          const searchIndex = writeSearchIndex(release, dataDir, target, trailStats, fragments, fixes, reviewed)
          if (guides.featuredSightings.length) {
            console.log('Featured sightings', guides.featuredSightings.length + ':',
              guides.featuredSightings.slice(0, 3).map((f) => f.speciesName + ' on ' + f.trailName).join(', '))
          }
          const discover = discovery.write(release, target, taxa, fragments, (id) => {
            const area = context?.trails[id]?.a
            return area === undefined ? undefined : context?.areas[area]?.name
          })
          const trailFragments = writeTrailFragments(release, fragments, target)
          writeFileSync(join(placeDir, release + '.bin'), buildPlaceIndex(release, dataDir, fragments))
          const featured = featuredTrails(candidates.filter((t) => !fragments[t.id]), context)
          if (featured) console.log('Featured trails', featured.slice(0, 3).map((t) => t.name).join(', '))
          const pinCritters = readPinCritters(release, dataDir, featured)
          console.log('Map pin animals', Object.values(pinCritters).join(', '))
          // Without guide bundles, trailhead facilities need files of their own if there is room.
          const detail = !!context && !guides.trailGuides && 18000 - count() - reserved >= contextBuckets
          if (context && !guides.trailGuides && !detail) console.log('No room for Overture facility detail')
          const trailContext = writeTrailContext(context, target, detail)
          writeFileSync(join(target, 'data', name),
            JSON.stringify({ ...JSON.parse(contents), clientMeta, manifestParts, manifestKinds, searchIndex, speciesNames,
              speciesPhotos,
              ...guides, trailFragments, trailContext, featured, pinCritters, discover, topo }))
        }
        const assets = Object.keys(bundle).filter((p) => p.startsWith('assets/')).map((p) => '/' + p)
        const art = ['day', 'night', 'day-overview', 'night-overview']
        const shell = [
          '/',
          ...assets.filter((p) => !p.endsWith('.woff2') || /-latin(?:-ext)?-/.test(p)),
          placeSearchPath + zipCentersAsset + '.bin',
        ]
        const serviceWorker = readFileSync('src/sw.js', 'utf8')
        const version = createHash('sha256')
          .update(serviceWorker)
          .update(readFileSync(join(target, 'index.html')))
          .update(JSON.stringify(assets))
          .update(zipCenters)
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
