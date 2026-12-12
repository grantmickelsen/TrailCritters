<script lang="ts">
  import { onMount } from 'svelte'
  import type { Map as MapGL, StyleSpecification } from 'maplibre-gl'
  import { PMTiles, Protocol } from 'pmtiles'
  import Plus from '@lucide/svelte/icons/plus'
  import Minus from '@lucide/svelte/icons/minus'
  import Maximize from '@lucide/svelte/icons/maximize'
  import Mountain from '@lucide/svelte/icons/mountain'
  import Sun from '@lucide/svelte/icons/sun'
  import Moon from '@lucide/svelte/icons/moon'
  import Compass from '@lucide/svelte/icons/compass'
  import MapIcon from '@lucide/svelte/icons/map'
  import BoxIcon from '@lucide/svelte/icons/box'
  import type Diorama from './Diorama.svelte'
  import { state, overlaps } from './model'
  import type { Box, Point, Meta, Line, Trail, Reading } from './model'
  import { root } from './data'
  export let meta: Meta
  export let now: number
  export let reading: Reading | undefined
  export let dark: boolean
  export let selected: Trail | undefined
  export let matching: string[] | undefined
  export let onSelect: (id: string) => void
  export let onView: (view: Box) => void
  export let sheet: number
  export let offline: boolean
  export let toggle: () => void
  let container: HTMLDivElement
  let model: Diorama | undefined
  let terrainModule: Promise<typeof import('./Diorama.svelte')> | undefined
  function loadTerrain() {
    return terrainModule ??= import('./Diorama.svelte').catch(error => {
      terrainModule = undefined
      throw error
    })
  }
  let flatTrail: Trail | undefined
  $: if (flatTrail && flatTrail !== selected) flatTrail = undefined
  $: inRelief = selected && flatTrail !== selected
  export function landing(rows?: Line[]) {
    if (inRelief) return model?.landing()
    if (!rows) return
    const rect = container.getBoundingClientRect()
    const top = rect.width === innerWidth ? 84 : 32
    const bottom = rect.height - sheet - 28
    const visible = (p: { x: number; y: number }) =>
      p.x > 20 && p.x < rect.width - 20 && p.y > top && p.y < bottom
    // Nearby pins can collapse into one. Prefer a visible match over a hidden anchor.
    const pin = markers.find((m) => m.id === rows[0]?.id && visible(m)) ?? markers.find(visible)
    const target = pin ?? rows.map((row) => position(row.anchor, frame)).find(visible)
    if (target) return { x: rect.left + target.x, y: target.y }
    return { x: rect.left + rect.width / 2, y: (top + bottom) / 2 }
  }
  let map: MapGL | undefined
  let failed = false,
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
  const corner = projectInitial(meta.reliefBounds[0])
  const side = projectInitial(meta.reliefBounds[1]).x - corner.x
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
  function creditUrl(name: string) {
    return root(meta) + name
  }
  function style(): StyleSpecification {
    return {
      version: 8,
      glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
      sources: {
        world: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', maxzoom: 12 },
        overview: {
          type: 'image',
          url: dark ? '/art/night.webp' : '/art/day.webp',
          coordinates: meta.reliefBounds as [Point, Point, Point, Point],
        },
        relief: {
          type: 'image',
          url: creditUrl('relief.webp'),
          coordinates: meta.reliefBounds as [Point, Point, Point, Point],
        },
      },
      layers: [
        {
          id: 'paper',
          type: 'background',
          paint: { 'background-color': dark ? '#283846' : '#f4ead5' },
        },
        {
          id: 'underlay',
          source: 'overview',
          minzoom: 7.5,
          type: 'raster',
          paint: { 'raster-opacity': 0.57, 'raster-fade-duration': 0 },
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
          id: 'terrain',
          source: 'relief',
          type: 'raster',
          minzoom: 7,
          paint: {
            'raster-opacity': ['interpolate', ['linear'], ['zoom'], 7, 0.68, 13, 0.48, 16, 0.24],
            'raster-fade-duration': 0,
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
  }
  const boundLayers = new Set<string>()
  let lastClick: MouseEvent | undefined
  function addTrails() {
    if (!map) return false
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
      const url = new URL(creditUrl(tile.path), location.href).href
      added = true
      let whole: ArrayBuffer | undefined
      protocol.add(
        new PMTiles({
          getKey: () => url,
          async getBytes(offset, length, signal) {
            if (!whole) {
              const r = await fetch(url, {
                signal,
                headers: { Range: 'bytes=' + offset + '-' + (offset + length - 1) },
              })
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
      if (tile.max === 12 && !meta.sample && !meta.baseline) {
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
      if (tile.max === 12)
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
  function highlight(line: Line | undefined, ids: string[] | undefined) {
    if (!map || !ready) return
    const color = dark ? '#e2a73e' : '#b5532f'
    const source = map.getSource('active') as import('maplibre-gl').GeoJSONSource
    const data = {
      type: 'FeatureCollection' as const,
      features: line
        ? [
            {
              type: 'Feature' as const,
              geometry: { type: 'MultiLineString' as const, coordinates: line.lines },
              properties: {},
            },
          ]
        : [],
    }
    if (!source) {
      map.addSource('active', { type: 'geojson', data })
      for (const [id, width, ink] of [
        ['glow', 12, '#ffe3a5'],
        ['active', 5, color],
      ] as const)
        map.addLayer({
          id,
          source: 'active',
          type: 'line',
          layout: { 'line-cap': 'round', 'line-join': 'round' },
          paint: { 'line-color': ink, 'line-width': width, 'line-blur': id === 'glow' ? 5 : 0 },
        })
    } else source.setData(data)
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
    map.moveLayer('glow')
    map.moveLayer('active')
  }
  function moved() {
    if (!map) return
    const a = map.unproject([0, window.innerWidth < 768 ? 68 : 0]),
      b = map.unproject([container.clientWidth, Math.max(70, container.clientHeight - sheet)])
    view = [a.lng, b.lat, b.lng, a.lat]
    zoom = map.getZoom()
    if (ready && !offline && (addTrails() || !map.getSource('active'))) highlight(selected, matching)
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
  export function fit(bounds: Box = state, instant = false) {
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
  function position(anchor: Point, revision: number) {
    const p = map?.project(anchor)
    return p ? { x: p.x, y: p.y } : projectInitial(anchor)
  }
  function pins(revision: number, ids?: Set<string>) {
    const result: (Meta['overview'][number] & { x: number; y: number })[] = []
    for (const item of meta.overview) {
      if (ids && !ids.has(item.id)) continue
      const p = position(item.anchor, revision)
      if (result.every((q) => Math.hypot(q.x - p.x, q.y - p.y) > 38)) result.push({ ...item, ...p })
    }
    return result
  }
  let lastDark = dark
  function load() {
    if (!map) return
    ready = true
    moved()
  }
  $: if (map && dark !== lastDark) {
    lastDark = dark
    ready = false
    map.once('style.load', load)
    map.setStyle(style(), { diff: false })
  }
  let highlightFrame = 0
  function refreshHighlight(line: Line | undefined, ids: string[] | undefined) {
    cancelAnimationFrame(highlightFrame)
    highlightFrame = requestAnimationFrame(() => {
      highlightFrame = requestAnimationFrame(() => highlight(line, ids))
    })
  }
  $: if (ready) refreshHighlight(selected, matching)
  $: if (ready && sheet >= 0) requestAnimationFrame(moved)
  $: matchingIds = matching ? new Set(matching) : undefined
  $: markers = pins(frame, matchingIds)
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
  $: labels = labelPositions(frame, markers)
  onMount(() => {
    let disposed = false
    Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')])
      .then(([{ default: gl }]) => {
        if (disposed) return
        gl.addProtocol('pmtiles', protocol.tile)
        map = new gl.Map({
          container,
          style: style(),
          center: [-119.5, 37],
          zoom: 5,
          minZoom: 3.6,
          maxZoom: 17,
          attributionControl: false,
          dragRotate: false,
          touchPitch: false,
          renderWorldCopies: false,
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
        fit(selected?.bounds ?? state, true)
        frame++
      })
      .catch(() => (failed = true))
    return () => {
      disposed = true
      cancelAnimationFrame(highlightFrame)
      map?.remove()
      map = undefined
    }
  })
</script>

<div class="cartography" class:blank={!!inRelief || (offline && !!selected)}>
  {#if !painted && !offline && !inRelief}
    <img
      class="initial-map"
      src={dark ? '/art/night-overview.webp' : '/art/day-overview.webp'}
      alt=""
      fetchpriority="high"
      onload={overviewLoaded}
      style:left={corner.x + 'px'}
      style:top={corner.y + 'px'}
      style:width={side + 'px'}
    />
  {/if}
  <div class="canvas" bind:this={container} style:opacity={painted || offline ? 1 : 0}></div>
  {#if selected && inRelief}
    {#await loadTerrain() then terrain}
      {#key selected}
        <svelte:component this={terrain.default} bind:this={model} trail={selected} {dark} {sheet} {now} {reading} {offline} />
      {/key}
    {:catch}
      <p class="map-error">Terrain unavailable. Choose Map to see the route.</p>
    {/await}
  {:else if failed || (offline && selected)}
    {#if selected}
      {@const b = selected.bounds}
      <svg class="outline" viewBox="0 0 400 400" aria-label="Saved trail outline">
        {#each selected.lines as line}
          <polyline
            fill="none"
            stroke="var(--rust)"
            stroke-width="4"
            points={line
              .map(([x, y]) =>
                [
                  200 + ((x - (b[0] + b[2]) / 2) * 310) / Math.max(b[2] - b[0], b[3] - b[1]),
                  200 - ((y - (b[1] + b[3]) / 2) * 310) / Math.max(b[2] - b[0], b[3] - b[1]),
                ].join(','),
              )
              .join(' ')}
          />
        {/each}
      </svg>
    {:else}<p class="map-error">Map unavailable. Search or browse the field guide.</p>{/if}
  {:else}
    {#if zoom < 7.5}
      {#each labels as label}
        <span
          style:left={label.x + 'px'}
          style:top={label.y + 'px'}
          class={'place ' + (label.kind || 'city')}
        >
          {label.name}
        </span>
      {/each}
    {/if}
    {#each markers as marker (marker.id)}
      {#if zoom < 10 || (meta.sample && marker.rich)}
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
          <span><Mountain size={18} strokeWidth={2.5} /></span><b>
            {zoom >= 12 ? 'Lots of life' : marker.name}
          </b>
        </button>
      {/if}
    {/each}
    <div class="north" aria-hidden="true">
      <strong>N</strong><Compass size={46} strokeWidth={1.2} />
    </div>
  {/if}
  {#if selected}
    <button
      class="view-switch"
      aria-label={inRelief ? 'Show map' : 'Show 3D terrain'}
      onclick={() => {
        if (inRelief) {
          flatTrail = selected
          requestAnimationFrame(() => selected && fit(selected.bounds, true))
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
          <button aria-label="Zoom in" onclick={() => map?.zoomIn({ duration: duration() })}>
            <Plus />
          </button>
          <button aria-label="Zoom out" onclick={() => map?.zoomOut({ duration: duration() })}>
            <Minus />
          </button>
        </div>
        <button aria-label="Fit California" title="Fit California" onclick={() => fit()}>
          <Maximize size={20} />
        </button>
      {/if}
    </div>
  {/if}
  {#if !inRelief}<div class="map-credit" style:bottom={sheet + 'px'}>
      © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> ·
      <a href="https://openmaptiles.org/">OpenMapTiles</a>
      · <a href="https://openfreemap.org/">OpenFreeMap</a>
    </div>{/if}
</div>
