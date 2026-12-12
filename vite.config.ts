import { defineConfig } from 'vitest/config'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { gzipSync } from 'node:zlib'
import { writeSearchIndex } from './tools/search-index'
import { cpSync, existsSync, readdirSync, writeFileSync, readFileSync } from 'node:fs'

export default defineConfig({
  plugins: [
    svelte(),
    {
      name: 'offline-shell',
      transformIndexHtml(html) {
        const pointer = JSON.parse(readFileSync('public/data/current.json', 'utf8'))
        const base = '/data/' + pointer.release + '/'
        const tags = ['/data/current.json', base + 'meta.json', base + 'aliases.json'].map((href) => ({
          tag: 'link',
          attrs: { rel: 'preload', href, as: 'fetch', crossorigin: 'anonymous' },
        }))
        return { html, tags }
      },
      writeBundle(_, bundle) {
        // Unpublished builds and prior snapshots can coexist locally with a pinned session.
        for (const path of readdirSync('public')) {
          if (path !== 'data' && path !== 'terrain') cpSync('public/' + path, 'dist/' + path, { recursive: true })
        }
        for (const name of ['current.json','baseline.json']) {
          const pointer = 'public/data/' + name
          if (!existsSync(pointer)) continue
          const contents = readFileSync(pointer, 'utf8')
          const {release} = JSON.parse(contents)
          if (!/^[a-z0-9-]+$/.test(release)) throw Error('Invalid release path')
          cpSync('public/data/' + release, 'dist/data/' + release, { recursive: true })
          const terrain = 'public/terrain/' + release
          if (existsSync(terrain)) cpSync(terrain, 'dist/terrain/' + release, { recursive: true })
          const searchLookup = writeSearchIndex(release)
          writeFileSync('dist/data/' + name, JSON.stringify({ ...JSON.parse(contents), searchLookup }))
        }
        const shell = [
          '/',
          ...Object.keys(bundle)
            .filter((p) => p.startsWith('assets/'))
            .map((p) => '/' + p),
          '/art/valley.webp',
          '/art/guide.webp',
          '/art/parks.webp',
          '/art/day-overview.webp',
          '/art/night-overview.webp',
        ]
        const app = Object.values(bundle).filter(
          (c) => c.type === 'chunk' && !c.fileName.startsWith('assets/maplibre-'),
        )
        console.log(
          'Application JS, including deferred chunks (gzip)',
          app.reduce((n, c) => n + (c.type === 'chunk' ? gzipSync(c.code).length : 0), 0),
        )
        writeFileSync(
          'dist/sw.js',
          readFileSync('src/sw.js', 'utf8').replace('/*SHELL*/[]', JSON.stringify(shell)),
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
