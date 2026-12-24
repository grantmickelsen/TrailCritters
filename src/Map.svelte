<script lang="ts">
  import { onMount } from 'svelte'
  import type { Map as MapGL, StyleSpecification } from 'maplibre-gl'
  import { PMTiles, Protocol } from 'pmtiles'
  import Plus from '@lucide/svelte/icons/plus'
  import Minus from '@lucide/svelte/icons/minus'
  import Maximize from '@lucide/svelte/icons/maximize'
  import PawPrint from '@lucide/svelte/icons/paw-print'
  import CritterShape from './CritterShape.svelte'
  import Sun from '@lucide/svelte/icons/sun'
  import Moon from '@lucide/svelte/icons/moon'
  import Compass from '@lucide/svelte/icons/compass'
  import MapIcon from '@lucide/svelte/icons/map'
  import BoxIcon from '@lucide/svelte/icons/box'
  import Search from '@lucide/svelte/icons/search'
  import type Diorama from './Diorama.svelte'
  import { state, overlaps, sharedRouteColor } from './model'
  import type { Box, Point, Meta, Line, ReportSection, Trail, Reading } from './model'
  import { root } from './data'
  import { rangedUrl } from './byte-range'
  import { reportAnchor, reportColor } from './report-sections'
  import { readTerrain } from './terrain-data'
  import { secondaryLayers } from './features'
  export let meta: Meta | undefined
  export let now: number
  export let reading: Reading | undefined
  export let dark: boolean
  export let selected: Trail | undefined
  export let hikeView: {
    id: string; name: string; bounds: Box; lines: Point[][]; shared: Point[]; frameLines: Point[][]
  } | undefined = undefined
  export let reports: ReportSection[] = []
  export let focusedReport: number | undefined = undefined
  export let matching: string[] | undefined
  export let onSelect: (id: string) => void
  export let onView: (view: Box) => void
  export let sheet: number
  export let startCenter: Point | undefined = undefined
  export let offline: boolean
  export let externalContent: boolean
  export let covered: boolean
  export let toggle: () => void
  /** Whether this screen offers "Search this area" after the person moves the map. */
  export let searchable = false
  export let onSearchArea: (view: Box) => void = () => {}
  // Set by the person's own pans and zooms, not by the app fitting a trail.
  let movedByPerson = false
  let container: HTMLDivElement
  let model: Diorama | undefined
  let terrainModule: Promise<typeof import('./Diorama.svelte')> | undefined
  function loadTerrain() {
    return terrainModule ??= import('./Diorama.svelte').catch(error => {
      terrainModule = undefined
      throw error
    })
  }
  let relief: { id: string; version: string; abort: AbortController; grid: ReturnType<typeof readTerrain>; failed: boolean } | undefined
  export function prepareRelief(id: string, version: string) {
    if (relief?.id === id && relief.version === version && !relief.failed) return
    relief?.abort.abort()
    const abort = new AbortController()
    const grid = readTerrain({ id, version }, abort.signal)
    const request = { id, version, abort, grid, failed: false }
    relief = request
    void grid.catch(() => { request.failed = true })
    void loadTerrain().catch(() => {})
  }
  let flatTrail: Trail | undefined
  $: if (flatTrail && flatTrail !== selected) flatTrail = undefined
  $: inRelief = selected && flatTrail !== selected
  $: displayed = selected && hikeView ? {
    ...selected, name: hikeView.name, bounds: hikeView.bounds, lines: hikeView.lines, anchor: hikeView.shared[0],
  } : selected
  $: terrainId = hikeView?.id ?? selected?.id
  function boundsForReports(sections: ReportSection[]): Box | undefined {
    if (!sections.length) return undefined
    const bounds: Box = [180, 90, -180, -90]
    for (const section of sections) for (const line of section.lines) for (const [x, y] of line) {
      bounds[0] = Math.min(bounds[0], x)
      bounds[1] = Math.min(bounds[1], y)
      bounds[2] = Math.max(bounds[2], x)
      bounds[3] = Math.max(bounds[3], y)
    }
    return bounds
  }
  $: reportBounds = boundsForReports(reports)
  $: detailBounds = hikeView?.bounds ?? reportBounds ?? selected?.bounds
  $: reportAnchors = reports.map(reportAnchor)
  export function showReportTerrain() {
    flatTrail = undefined
  }
  export function trailLanding(id: string) {
    if (selected?.id !== id || covered || !container) return
    const rect = container.getBoundingClientRect()
    const anchor = inRelief ? undefined : position(selected.anchor, frame)
    const point = anchor ? { x: rect.left + anchor.x, y: rect.top + anchor.y } : model?.landing()
    if (point && point.x > rect.left + 16 && point.x < rect.right - 16 &&
        point.y > rect.top + 16 && point.y < rect.bottom - sheet - 16) return point
  }
  let map: MapGL | undefined
  let failed = !meta,
    ready = false,
    frame = 0,
    painted = false
  const initialWidth = innerWidth >= 768 ? innerWidth - 380 : innerWidth
  const margin = initialWidth < 520 ? 24 : 58
  const top = initialWidth < 520 ? 102 : margin
  const initialHeight = innerHeight - sheet - top - margin
  const mercator = (lat: number) => (Math.asinh(Math.tan((lat * Math.PI) / 180)) * 180) / Math.PI
  const scale = Math.min(
    (initialWidth - 2 * margin) / (state[2] - state[0]),
    initialHeight / (mercator(state[3]) - mercator(state[1])),
  )
  function projectInitial([lng, lat]: Point) {
    return {
      x: initialWidth / 2 + (lng - (state[0] + state[2]) / 2) * scale,
      y:
        top +
        initialHeight / 2 +
        ((mercator(state[3]) + mercator(state[1])) / 2 - mercator(lat)) * scale,
    }
  }
  const corner = meta ? projectInitial(meta.reliefBounds[0]) : { x: 0, y: 0 }
  const side = meta ? projectInitial(meta.reliefBounds[1]).x - corner.x : 0
  function overviewLoaded() {
    requestAnimationFrame(() => {
      if (!performance.getEntriesByName('california-map').length) performance.mark('california-map')
    })
  }
  let zoom = 5
  let view = state
  const places: [string, number, number, string?][] = [
    ['OREGON', -120.6, 42.62, 'state'],
    ['NEVADA', -116.95, 39.19, 'state'],
    ['ARIZONA', -112.3, 34.4, 'state'],
    ['CALIFORNIA', -119.84, 36.49, 'state ca'],
    ['Pacific Ocean', -124.6, 34.8, 'sea'],
    ['Sacramento', -121.49, 38.58],
    ['San Francisco', -122.42, 37.77],
    ['Los Angeles', -118.24, 34.05],
    ['San Diego', -117.16, 32.72],
    ['Fresno', -119.79, 36.74],
    ['Redding', -122.39, 40.59],
    ['Las Vegas', -115.14, 36.17],
    ['Reno', -119.81, 39.53],
    ['Eureka', -124.16, 40.8],
    ['Bakersfield', -119.02, 35.37],
    ['Santa Barbara', -119.7, 34.42],
    ['Portland', -122.68, 45.52],
    ['Tijuana', -117.03, 32.51],
    ['Monterey', -121.9, 36.6],
  ]
  const duration = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 240)
  function style(catalog: Meta): StyleSpecification {
    const spec: StyleSpecification = {
      version: 8,
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: {
        world: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', maxzoom: 12 },
        overview: {
          type: 'image',
          url: dark ? '/art/night-overview.webp' : '/art/day-overview.webp',
          coordinates: catalog.reliefBounds as [Point, Point, Point, Point],
        },
      },
      layers: [
        {
          id: 'paper',
          type: 'background',
          paint: { 'background-color': dark ? '#283846' : '#f4ead5' },
        },
        {
          id: 'wood',
          source: 'world',
          'source-layer': 'landcover',
          type: 'fill',
          filter: ['in', 'class', 'wood', 'grass', 'scrub'],
          paint: { 'fill-color': dark ? '#294d4b' : '#a8b98a', 'fill-opacity': 0.52 },
        },
        {
          id: 'park',
          source: 'world',
          'source-layer': 'park',
          type: 'fill',
          paint: {
            'fill-color': dark ? '#30564e' : '#a8b98a',
            'fill-opacity': 0.5,
            'fill-outline-color': dark ? '#85a089' : '#617854',
          },
        },
        {
          id: 'water',
          source: 'world',
          'source-layer': 'water',
          type: 'fill',
          paint: { 'fill-color': dark ? '#122335' : '#7fa9a6' },
        },
        {
          id: 'borders',
          source: 'world',
          'source-layer': 'boundary',
          type: 'line',
          filter: ['<=', 'admin_level', 4],
          paint: { 'line-color': dark ? '#84928c' : '#8c8267', 'line-width': 1.4 },
        },
        {
          id: 'overview',
          type: 'raster',
          source: 'overview',
          maxzoom: 7.5,
          paint: { 'raster-fade-duration': 0 },
        },
        ...['place', 'park'].map((layer) => ({
          id: layer + '-names',
          type: 'symbol' as const,
          source: 'world',
          'source-layer': layer,
          minzoom: 7.5,
          layout: {
            'text-field': '{name}',
            'text-font': ['Noto Sans Regular'],
            'text-size': 13,
            'text-max-width': 9,
          },
          paint: {
            'text-color': dark ? '#fff2d8' : '#374434',
            'text-halo-color': dark ? '#152437' : '#f4ead5',
            'text-halo-width': 1.6,
          },
        })),
      ],
    }
    // Basemap wood, grass and scrub fill is a secondary vegetation layer.
    if (!secondaryLayers) spec.layers = spec.layers.filter((layer) => layer.id !== 'wood')
    if (!externalContent) {
      delete spec.glyphs
      delete spec.sources.world
      spec.layers = spec.layers.filter((layer) => !('source' in layer && layer.source === 'world'))
    }
    return spec
  }
  function addMapDetail() {
    // MapLibre loads image sources when added, even below their layers' minimum zoom.
    if (!map || !meta || zoom < 7 || map.getSource('relief')) return
    const coordinates = meta.reliefBounds as [Point, Point, Point, Point]
    map.addSource('underlay', {
      type: 'image',
      url: dark ? '/art/night.webp' : '/art/day.webp',
      coordinates,
    })
    map.addLayer({
      id: 'underlay',
      source: 'underlay',
      minzoom: 7.5,
      type: 'raster',
      paint: { 'raster-opacity': 0.57, 'raster-fade-duration': 0 },
    }, externalContent ? (secondaryLayers ? 'wood' : 'park') : 'overview')
    map.addSource('relief', { type: 'image', url: root(meta) + 'relief.webp', coordinates })
    map.addLayer({
      id: 'terrain',
      source: 'relief',
      type: 'raster',
      minzoom: 7,
      paint: {
        'raster-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.68, 13, 0.48, 16, 0.24],
        'raster-fade-duration': 0,
      },
    }, externalContent ? 'water' : 'overview')
  }
  const boundLayers = new Set<string>()
  let lastClick: MouseEvent | undefined
  // True while trail tiles for the view are still downloading, so an empty map
  // reads as loading rather than as a place with no trails.
  let trailsLoading = false
  function checkTrails() {
    if (!map || !meta) return
    const loaded = map
    trailsLoading = meta.tiles.some((_, i) => !!loaded.getSource('trails' + i) && !loaded.isSourceLoaded('trails' + i))
  }
  function addTrails() {
    if (!map || !meta) return false
    let added = false
    for (const [i, tile] of meta.tiles.entries()) {
      const key = 'trails' + i
      if (
        map.getSource(key) ||
        !overlaps(tile.bounds, view) ||
        zoom < tile.min - 1 ||
        (zoom >= tile.max + 2 && tile.max < 12)
      )
        continue
      const url = new URL(root(meta) + tile.path, location.href).href
      added = true
      // Read just the tiles in view through the /r/ byte-range path; a host
      // without it gets the archive once, whole.
      let ranged = rangedUrl(url)
      let whole: ArrayBuffer | undefined
      protocol.add(
        new PMTiles({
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
        }),
      )
      map.addSource(key, { type: 'vector', url: 'pmtiles://' + url })
      const source = {
        source: key,
        'source-layer': 'trails',
        minzoom: tile.min,
        maxzoom: tile.max === 12 ? 24 : tile.max + 1,
      }
      map.addLayer({
        ...source,
        id: key,
        type: 'line',
        paint: {
          'line-color': dark ? '#e2a73e' : '#b5532f',
          'line-width': ['interpolate', ['linear'], ['zoom'], 4, 0.35, 7, 0.8, 10, 2, 13, 3.5],
          'line-dasharray': [2, 1.4],
        },
      })
      map.addLayer({
        ...source,
        id: key + '-hit',
        type: 'line',
        paint: { 'line-width': 20, 'line-opacity': 0 },
      })
      if (!boundLayers.has(key)) {
        boundLayers.add(key)
        map.on('click', key + '-hit', (e) => {
          const id = e.features?.[0]?.properties.trail_id
          if (id && lastClick !== e.originalEvent) {
            lastClick = e.originalEvent
            onSelect(id)
          }
        })
        map.on('mouseenter', key + '-hit', () => {
          if (map) map.getCanvas().style.cursor = 'pointer'
        })
        map.on('mouseleave', key + '-hit', () => {
          if (map) map.getCanvas().style.cursor = ''
        })
      }
      if (externalContent && tile.max === 12 && !meta.sample && !meta.baseline) {
        map.addLayer({
          ...source,
          id: key + '-rich',
          'source-layer': 'richness',
          type: 'symbol',
          minzoom: 12,
          layout: {
            'text-field': 'Lots of life',
            'text-size': 14,
            'text-font': ['Noto Sans Regular'],
            'text-padding': 8,
          },
          paint: {
            'text-halo-color': dark ? '#152437' : '#f4ead5',
            'text-halo-width': 3,
            'text-color': dark ? '#e2a73e' : '#87401d',
          },
        })
      }
      if (externalContent && tile.max === 12)
        map.addLayer({
          ...source,
          id: key + '-names',
          type: 'symbol',
          minzoom: 12,
          layout: {
            'symbol-placement': 'line',
            'text-field': '{name}',
            'text-size': 13,
            'text-font': ['Noto Sans Regular'],
          },
          paint: {
            'text-halo-color': dark ? '#152437' : '#f4ead5',
            'text-halo-width': 2,
            'text-color': dark ? '#fff2d8' : '#2f3b2f',
          },
        })
    }
    return added
  }
  const protocol = new Protocol()
  function highlight(line: Line | undefined, ids: string[] | undefined, sections: ReportSection[],
    shared: Point[] | undefined, focus = focusedReport) {
    if (!map || !meta || !ready || inRelief) return
    const color = dark ? '#e2a73e' : '#b5532f'
    const source = map.getSource('active') as import('maplibre-gl').GeoJSONSource
    const data = {
      type: 'FeatureCollection' as const,
      features: line?.lines.map((part) => ({
        type: 'Feature' as const,
        geometry: { type: 'LineString' as const, coordinates: part },
        properties: { color: part === shared ? sharedRouteColor(dark) : color },
      })) ?? [],
    }
    if (!source) {
      map.addSource('active', { type: 'geojson', data })
      for (const [id, width] of [
        ['glow', 12],
        ['active', 5],
      ] as const)
        map.addLayer({
          id,
          source: 'active',
          type: 'line',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': id === 'glow' ? '#ffe3a5' : ['get', 'color'],
            'line-width': width, 'line-blur': id === 'glow' ? 5 : 0,
          },
        })
    } else source.setData(data)
    for (const id of ['glow', 'active']) {
      map.setPaintProperty(id, 'line-opacity', sections.length ? 0.18 : 1)
      map.moveLayer(id)
    }
    const reportsSource = map.getSource('wildlife-sections') as import('maplibre-gl').GeoJSONSource | undefined
    if (sections.length || reportsSource) {
      const observations = {
        type: 'FeatureCollection' as const,
        features: sections.map((section, index) => ({
          type: 'Feature' as const,
          geometry: { type: 'MultiLineString' as const, coordinates: section.lines },
          properties: { color: reportColor(index), opacity: focus === undefined || focus === index ? 1 : 0.22 },
        })),
      }
      if (reportsSource) reportsSource.setData(observations)
      else {
        map.addSource('wildlife-sections', { type: 'geojson', data: observations })
        map.addLayer({
          id: 'wildlife-sections', source: 'wildlife-sections', type: 'line',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: {
            'line-color': ['get', 'color'],
            'line-opacity': ['get', 'opacity'],
            'line-width': 6,
          },
        })
      }
      map.moveLayer('wildlife-sections')
    }
    // Detail archives can arrive after the selected outline.
    meta.tiles.forEach((_, i) => {
      const key = 'trails' + i
      if (map?.getLayer(key))
        map.setPaintProperty(
          key,
          'line-opacity',
          line
            ? 0.24
            : ids
              ? ['case', ['in', ['get', 'trail_id'], ['literal', ids]], 1, 0.18]
              : ['interpolate', ['linear'], ['zoom'], 4, 0.1, 6, 0.3, 9, 0.85, 12, 1],
        )
    })
  }
  function moved() {
    if (!map) return
    const a = map.unproject([0, window.innerWidth < 768 ? 68 : 0]),
      b = map.unproject([container.clientWidth, Math.max(70, container.clientHeight - sheet)])
    view = [a.lng, b.lat, b.lng, a.lat]
    zoom = map.getZoom()
    if (ready && !inRelief && !offline) {
      addMapDetail()
      if (addTrails() || !map.getSource('active')) highlight(displayed, matching, reports, hikeView?.shared)
    }
    onView(view)
  }
  export function restore(bounds: Box) {
    if (!map) return
    const top = window.innerWidth < 768 ? 68 : 0
    map.fitBounds(bounds, {
      duration: 0,
      padding: { top, bottom: sheet, left: 0, right: 0 },
      maxZoom: 17,
    })
  }
  // A box asked for before the map exists, such as a shared "Search this area" link.
  let pendingBox: Box | undefined
  export function fit(bounds: Box = state, instant = false) {
    if (!map) pendingBox = bounds
    if (!map || inRelief) return
    const margin = container.clientWidth < 520 ? 24 : 58
    const top = container.clientWidth < 520 ? 102 : margin
    if (container.clientHeight - sheet <= top + margin) return
    map.fitBounds(bounds, {
      duration: instant ? 0 : duration(),
      padding: { top, bottom: sheet + margin, left: margin, right: margin },
      maxZoom: 15,
    })
  }
  export function focusArea(point: Point) {
    if (!map || inRelief) return
    const top = window.innerWidth < 768 ? 68 : 0
    map.easeTo({ center: point, zoom: 9.5, offset: [0, (top - sheet) / 2], duration: 0 })
  }
  $: if (map && startCenter) focusArea(startCenter)
  function position(anchor: Point, revision: number) {
    const p = map?.project(anchor)
    return p ? { x: p.x, y: p.y } : projectInitial(anchor)
  }
  function pins(revision: number, ids?: Set<string>) {
    const result: (Meta['overview'][number] & { x: number; y: number })[] = []
    for (const item of meta?.overview ?? []) {
      if (ids && !ids.has(item.id)) continue
      const p = position(item.anchor, revision)
      if (result.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > 38)) result.push({ ...item, ...p })
    }
    return result
  }
  let lastDark = dark
  let lastExternalContent = externalContent
  function load() {
    if (!map) return
    ready = true
    moved()
  }
  $: if (map && meta && (dark !== lastDark || externalContent !== lastExternalContent)) {
    lastDark = dark
    lastExternalContent = externalContent
    ready = false
    map.once('style.load', load)
    map.setStyle(style(meta), { diff: false })
  }
  let highlightFrame = 0
  function refreshHighlight(line: Line | undefined, ids: string[] | undefined, sections: ReportSection[],
    shared: Point[] | undefined, focus: number | undefined) {
    cancelAnimationFrame(highlightFrame)
    highlightFrame = requestAnimationFrame(() => {
      highlightFrame = requestAnimationFrame(() => highlight(line, ids, sections, shared, focus))
    })
  }
  $: if (ready && !inRelief) refreshHighlight(displayed, matching, reports, hikeView?.shared, focusedReport)
  function outlinePoint([x, y]: Point, b: Box): Point {
    const extent = Math.max(b[2] - b[0], b[3] - b[1], 0.00001)
    return [200 + ((x - (b[0] + b[2]) / 2) * 310) / extent,
      200 - ((y - (b[1] + b[3]) / 2) * 310) / extent]
  }
  function outlinePoints(line: Point[], b: Box) {
    return line.map(point => outlinePoint(point, b).join(',')).join(' ')
  }
  $: if (ready && sheet >= 0 && !inRelief) requestAnimationFrame(moved)
  $: matchingIds = matching ? new Set(matching) : undefined
  $: markers = inRelief ? [] : pins(frame, matchingIds)
  function pinInView(marker: { x: number; y: number }, revision: number, sheetHeight: number) {
    const width = container?.clientWidth || initialWidth
    const height = container?.clientHeight || innerHeight
    return marker.x >= 22 && marker.x <= width - 22 &&
      marker.y >= (innerWidth < 768 ? 88 : 22) && marker.y <= height - sheetHeight - 28
  }
  function labelPositions(revision: number, items: ReturnType<typeof pins>) {
    const width = container?.clientWidth ?? 0
    const result: { name: string; kind?: string; x: number; y: number }[] = []
    for (const [name, lng, lat, kind] of places) {
      const p = position([lng, lat], revision)
      const half = name.length * (kind ? 6 : 3.8)
      if (kind === 'sea' && width < 540) continue
      if (kind === 'state ca') {
        p.x -= 16
        p.y += 14
      }
      if (p.x < half || p.x > width - half || p.y < 12) continue
      for (const dy of [0, 22, -24, 35, -38]) {
        if (items.some((m) => Math.abs(m.x - p.x) < half + 16 && Math.abs(m.y - p.y - dy) < 26))
          continue
        if (
          result.some(
            (t) =>
              Math.abs(t.x - p.x) < half + t.name.length * 4 &&
              Math.abs(t.y - p.y - dy) < (t.kind === 'state ca' ? 53 : 17),
          )
        )
          continue
        result.push({ name, kind, x: p.x, y: p.y + dy })
        break
      }
    }
    return result
  }
  $: labels = inRelief ? [] : labelPositions(frame, markers)
  onMount(() => {
    const catalog = meta
    if (!catalog) return
    let disposed = false
    Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')])
      .then(([{ default: gl }]) => {
        if (disposed) return
        gl.addProtocol('pmtiles', protocol.tile)
        map = new gl.Map({
          container,
          style: style(catalog),
          center: [-119.5, 37],
          zoom: 5,
          minZoom: 3.6,
          maxZoom: 17,
          attributionControl: false,
          dragRotate: false,
          touchPitch: false,
          renderWorldCopies: false,
        })
        map.getCanvas().setAttribute('aria-label', 'Interactive California trail map')
        map.getCanvas().setAttribute('aria-describedby', 'map-keyboard-help')
        map.on('movestart', (event) => {
          if (event.originalEvent) movedByPerson = true
        })
        map.on('move', () => {
          frame++
          zoom = map!.getZoom()
        })
        map.on('moveend', () => {
          if (location.search.includes('lab=1')) performance.mark('trailcritters-moveend')
          moved()
        })
        map.once('style.load', load)
        map.on('sourcedata', checkTrails)
        map.on('idle', () => (trailsLoading = false))
        map.on('render', () => {
          if (
            map &&
            ready &&
            !painted &&
            map.getSource('overview') &&
            (zoom >= 7.5 || map.isSourceLoaded('overview'))
          ) {
            painted = true
            overviewLoaded()
          }
        })
        const first = detailBounds ?? pendingBox
        pendingBox = undefined
        if (first || !startCenter) fit(first ?? state, true)
        frame++
      })
      .catch(() => (failed = true))
    return () => {
      disposed = true
      relief?.abort.abort()
      cancelAnimationFrame(highlightFrame)
      map?.remove()
      map = undefined
    }
  })
</script>

<section class="cartography" aria-label="Trail map" inert={covered}
  class:blank={!!inRelief || (offline && !!selected)}>
  {#if meta && !painted && !offline && !inRelief}
    <img
      class="initial-map"
      src={dark ? '/art/night-overview.webp' : '/art/day-overview.webp'}
      alt=""
      crossorigin="anonymous"
      fetchpriority="high"
      onload={overviewLoaded}
      style:left={corner.x + 'px'}
      style:top={corner.y + 'px'}
      style:width={side + 'px'}
    />
  {/if}
  <div class="canvas" bind:this={container} inert={!painted && !offline}
    style:opacity={painted || offline ? 1 : 0}></div>
  <p id="map-keyboard-help" class="visually-hidden">
    Use the arrow keys to pan and the plus and minus keys to zoom. Use field guide search to find
    trails and species by name.
  </p>
  {#if displayed && terrainId && inRelief}
    {#await loadTerrain() then terrain}
      {#key displayed.version + '/' + terrainId}
        <svelte:component this={terrain.default} bind:this={model} trail={displayed}
          {terrainId} context={meta} shared={hikeView?.shared} frameLines={hikeView?.frameLines}
          pendingGrid={relief?.id === terrainId && relief.version === displayed.version ? relief.grid : undefined}
          {dark} {sheet} {now} {reading} {offline} {externalContent} {covered} {reports} {focusedReport} />
      {/key}
    {:catch}
      <p class="map-error">Terrain unavailable. Choose Map to see the route.</p>
    {/await}
  {:else if failed || (offline && selected)}
    {#if displayed}
      {@const b = detailBounds ?? displayed.bounds}
      <svg class="outline" role="img" viewBox="0 0 400 400" aria-label={'Trail outline for ' + displayed.name}>
        {#each displayed.lines as line}
          <polyline
            fill="none"
            stroke={line === hikeView?.shared ? 'var(--shared-trail)' : 'var(--rust)'}
            opacity={reports.length ? 0.25 : 1}
            stroke-width="4"
            points={outlinePoints(line, b)}
          />
        {/each}
        {#each reports as section, i}
          {#each section.lines as line}
            <polyline fill="none" stroke={reportColor(i)} stroke-width="6"
              opacity={focusedReport === undefined || focusedReport === i ? 1 : 0.22}
              stroke-linecap="round" stroke-linejoin="round" points={outlinePoints(line, b)} />
          {/each}
        {/each}
        {#each reportAnchors as anchor, i}
          {@const [x, y] = outlinePoint(anchor, b)}
          <g opacity={focusedReport === undefined || focusedReport === i ? 1 : 0.35}>
            <circle cx={x} cy={y} r="11" fill={reportColor(i)} stroke="#152b31" stroke-width="2" />
            <text x={x} y={y} dy=".34em" text-anchor="middle" font-size="13" font-weight="800" fill="#152b31">{i + 1}</text>
          </g>
        {/each}
      </svg>
    {:else}<p class="map-error">Map unavailable. Search or browse the field guide.</p>{/if}
  {:else}
    {#if painted}
      {#each reportAnchors as anchor, i}
        {@const label = position(anchor, frame)}
        {#if pinInView(label, frame, sheet)}
          <span class="section-number map-section-number" aria-hidden="true" style:left={label.x + 'px'}
            style:top={label.y + 'px'} style:--section-color={reportColor(i)}
            style:opacity={focusedReport === undefined || focusedReport === i ? 1 : 0.35}>{i + 1}</span>
        {/if}
      {/each}
    {/if}
    {#if zoom < 7.5 || !externalContent}
      {#each labels as label}
        <span
          style:left={label.x + 'px'}
          style:top={label.y + 'px'}
          class={'place ' + (label.kind || 'city')}
          aria-hidden="true"
        >
          {label.name}
        </span>
      {/each}
    {/if}
    {#each markers as marker (marker.id)}
      {@const critter = meta?.pinCritters?.[marker.id]}
      {#if (zoom < 10 || (meta?.sample && marker.rich)) && pinInView(marker, frame, sheet)}
        <button
          class="pin"
          class:rich={marker.rich && zoom >= 12}
          class:muted={selected && selected.id !== marker.id}
          class:hot={!!matching || !!selected}
          style:left={marker.x + 'px'}
          style:top={marker.y + 'px'}
          aria-label={marker.name + ' · ' + marker.area}
          title={marker.name}
          onclick={() => onSelect(marker.id)}
        >
          <span>{#if critter}<CritterShape kind={critter} tight />{:else}<PawPrint size={18} fill="currentColor" />{/if}</span><b>
            {zoom >= 12 ? 'Lots of life' : marker.name}
          </b>
        </button>
      {/if}
    {/each}
    <div class="north" aria-hidden="true">
      <strong>N</strong><Compass size={46} strokeWidth={1.2} />
    </div>
    {#if trailsLoading && painted}<p class="map-status" role="status">Loading trails…</p>{/if}
    {#if searchable && movedByPerson && !covered}
      <button class="search-area" onclick={() => {
        movedByPerson = false
        onSearchArea(view)
      }}><Search size={16} />Search this area</button>
    {/if}
  {/if}
  {#if selected}
    <button
      class="view-switch"
      aria-label={inRelief ? 'Show map' : 'Show 3D terrain'}
      onclick={() => {
        if (inRelief) {
          flatTrail = selected
          requestAnimationFrame(() => detailBounds && fit(detailBounds, true))
        } else flatTrail = undefined
      }}
    >
      {#if inRelief}<MapIcon size={17} /> Map{:else}<BoxIcon size={17} /> 3D terrain{/if}
    </button>
  {/if}
  {#if inRelief || (!failed && !(offline && selected))}
    <div class="map-tools">
      <button
        title={dark ? 'Day map' : 'Campfire map'}
        aria-label={dark ? 'Day map' : 'Campfire map'}
        onclick={toggle}
      >
        {#if dark}<Sun />{:else}<Moon />{/if}
      </button>
      {#if !inRelief}
        <div>
          <button aria-label="Zoom in" disabled={!map} onclick={() => { movedByPerson = true; map?.zoomIn({ duration: duration() }) }}>
            <Plus />
          </button>
          <button aria-label="Zoom out" disabled={!map} onclick={() => { movedByPerson = true; map?.zoomOut({ duration: duration() }) }}>
            <Minus />
          </button>
        </div>
        <button aria-label="Fit California" title="Fit California" disabled={!map} onclick={() => fit()}>
          <Maximize size={20} />
        </button>
      {/if}
    </div>
  {/if}
  {#if !inRelief}<div class="map-credit" style:bottom={sheet + 'px'}>
      © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> ·
      {#if externalContent}<a href="https://openmaptiles.org/">OpenMapTiles</a>
      · <a href="https://openfreemap.org/">OpenFreeMap</a>{/if}
      {#if reports.length} · <a href="https://www.overturemaps.org/">Overture Maps</a>{/if}
    </div>{/if}
</section>
