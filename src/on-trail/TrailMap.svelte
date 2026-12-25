<script lang="ts">
  import { onMount } from 'svelte'
  import type { GeoJSONSource, Map as MapGL, StyleSpecification } from 'maplibre-gl'
  import Camera from '@lucide/svelte/icons/camera'
  import CarIcon from '@lucide/svelte/icons/car'
  import Droplet from '@lucide/svelte/icons/droplet'
  import Info from '@lucide/svelte/icons/info'
  import LocateFixed from '@lucide/svelte/icons/locate-fixed'
  import MapPin from '@lucide/svelte/icons/map-pin'
  import Navigation from '@lucide/svelte/icons/navigation'
  import PawPrint from '@lucide/svelte/icons/paw-print'
  import SquareParking from '@lucide/svelte/icons/square-parking'
  import Toilet from '@lucide/svelte/icons/toilet'
  import { facilityLabel, type Facility } from '../context'
  import type { Point } from '../model'
  import type { Grid } from '../terrain-data'
  import { mapProtocol, mapScheme } from './offline-map'
  import { contours, metersPerDegree, stretch, type Route } from './route'
  import { isRough, type Fix, type TrackPoint, type Waypoint } from './tracker'

  // The walking map: the trail and what's left of it, the recorded track, and
  // the hiker. It draws the trail and contours with no basemap at all.
  export let lines: Point[][]
  export let route: Route
  export let s = 0
  export let track: TrackPoint[][] = []
  export let fix: Fix | undefined = undefined
  export let heading: number | undefined = undefined
  /** Where the trail is, while the hiker is off it. */
  export let backTo: Point | undefined = undefined
  export let facilities: Facility[] = []
  export let waypoints: Waypoint[] = []
  /** Where the hiker parked. */
  export let car: Point | undefined = undefined
  export let grid: Grid | undefined
  export let dark: boolean
  export let basemap: boolean
  /** Pixels covered by the panel at the bottom. */
  export let covered = 0
  /** Keep the hiker in view, once there is a hike to follow. */
  export let following = false

  let container: HTMLDivElement, map: MapGL | undefined
  let ready = false, failed = false, frame = 0
  let mode: 'free' | 'north' | 'heading' = 'free'
  $: if (following && mode === 'free' && !leftFollow) mode = 'north'
  let leftFollow = false
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

  const collection = (parts: Point[][], properties: object = {}) => ({
    type: 'FeatureCollection' as const,
    features: parts.filter((part) => part.length > 1).map((coordinates) =>
      ({ type: 'Feature' as const, geometry: { type: 'LineString' as const, coordinates }, properties })),
  })
  function contourData(ground: Grid | undefined) {
    if (!ground) return collection([])
    const feet = ground.z.map((z) => z / 3.048), range = feet.reduce((a, b) => Math.max(a, b)) - feet.reduce((a, b) => Math.min(a, b))
    const step = [10, 20, 40, 80, 100, 200, 400].find((value) => range / value <= 40) ?? 500
    return {
      type: 'FeatureCollection' as const,
      features: contours(ground, step).map(({ feet: height, major, lines: parts }) => ({
        type: 'Feature' as const, geometry: { type: 'MultiLineString' as const, coordinates: parts },
        properties: { major, label: height.toLocaleString('en-US') + ' ft' },
      })),
    }
  }

  function style(night: boolean): StyleSpecification {
    const ink = night ? '#fff2d8' : '#374434', paper = night ? '#152437' : '#f4ead5'
    const text = (size: number) => ({ 'text-font': ['Noto Sans Regular'], 'text-size': size, 'text-max-width': 8 })
    const halo = { 'text-color': ink, 'text-halo-color': paper, 'text-halo-width': 1.6 }
    const round = { 'line-cap': 'round' as const, 'line-join': 'round' as const }
    const world = { source: 'world' }
    const base: StyleSpecification['layers'] = basemap ? [
      { ...world, id: 'wood', type: 'fill', 'source-layer': 'landcover', filter: ['in', 'class', 'wood', 'grass'],
        paint: { 'fill-color': night ? '#294d4b' : '#a8b98a', 'fill-opacity': 0.45 } },
      { ...world, id: 'water', type: 'fill', 'source-layer': 'water', paint: { 'fill-color': night ? '#0f3045' : '#7fa9a6' } },
      { ...world, id: 'streams', type: 'line', 'source-layer': 'waterway',
        paint: { 'line-color': night ? '#2f6a86' : '#5b9099', 'line-width': 1.4 } },
    ] : []
    const ways: StyleSpecification['layers'] = basemap ? [
      { ...world, id: 'roads', type: 'line', 'source-layer': 'transportation', layout: round,
        filter: ['in', 'class', 'motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service'],
        paint: { 'line-color': night ? '#6f7f8b' : '#fffaf0',
          'line-width': ['interpolate', ['linear'], ['zoom'], 11, 0.8, 16, 6] } },
      { ...world, id: 'paths', type: 'line', 'source-layer': 'transportation', filter: ['in', 'class', 'path', 'track'],
        paint: { 'line-color': night ? '#c9b48a' : '#7b5b3c', 'line-width': 1.6, 'line-dasharray': [2, 1.5] } },
    ] : []
    const names: StyleSpecification['layers'] = basemap ? [
      { ...world, id: 'way-names', type: 'symbol', 'source-layer': 'transportation_name', minzoom: 13,
        layout: { ...text(12), 'text-field': '{name}', 'symbol-placement': 'line',
          // Beside a path rather than on it, so names never cover the route.
          'text-offset': ['case', ['==', ['get', 'class'], 'path'], ['literal', [0, 1.1]], ['literal', [0, 0]]] }, paint: halo },
      { ...world, id: 'water-names', type: 'symbol', 'source-layer': 'water_name',
        layout: { ...text(12), 'text-field': '{name}' }, paint: halo },
      { ...world, id: 'peaks', type: 'symbol', 'source-layer': 'mountain_peak', minzoom: 11,
        layout: { ...text(12), 'text-field': ['concat', '▲ ', ['get', 'name'], ['case', ['has', 'ele_ft'],
          ['concat', '\n', ['to-string', ['get', 'ele_ft']], ' ft'], '']] }, filter: ['has', 'name'], paint: halo },
      { ...world, id: 'places', type: 'symbol', 'source-layer': 'place',
        layout: { ...text(14), 'text-field': '{name}' }, paint: halo },
    ] : []
    const rust = night ? '#f3bc64' : '#b5532f'
    return {
      version: 8,
      glyphs: basemap ? mapScheme + '://font/{fontstack}/{range}' : undefined,
      sources: {
        ...(basemap ? { world: { type: 'vector' as const, tiles: [mapScheme + '://tile/{z}/{x}/{y}'], minzoom: 0, maxzoom: 14 } } : {}),
        contours: { type: 'geojson', data: contourData(grid) },
        trail: { type: 'geojson', data: collection(lines) },
        ahead: { type: 'geojson', data: collection([]) },
        track: { type: 'geojson', data: collection([]) },
        back: { type: 'geojson', data: collection([]) },
      },
      layers: [
        { id: 'paper', type: 'background', paint: { 'background-color': paper } },
        ...base,
        { id: 'contours', type: 'line', source: 'contours', minzoom: 11,
          paint: { 'line-color': night ? '#8a9a94' : '#8f7a55', 'line-opacity': ['case', ['get', 'major'], 0.65, 0.32],
            'line-width': ['case', ['get', 'major'], 1.1, 0.7] } },
        ...ways,
        { id: 'trail-edge', type: 'line', source: 'trail', layout: round, paint: { 'line-color': paper, 'line-width': 8 } },
        { id: 'trail', type: 'line', source: 'trail', layout: round, paint: { 'line-color': rust, 'line-width': 4, 'line-opacity': 0.45 } },
        { id: 'ahead', type: 'line', source: 'ahead', layout: round, paint: { 'line-color': rust, 'line-width': 5 } },
        { id: 'track', type: 'line', source: 'track', layout: round,
          paint: { 'line-color': night ? '#8bd6d2' : '#236c72', 'line-width': 3.5 } },
        { id: 'back', type: 'line', source: 'back',
          paint: { 'line-color': night ? '#ff9d7a' : '#a3201a', 'line-width': 3, 'line-dasharray': [1, 1.2] } },
        ...names,
      ],
    }
  }
  // The parent refreshes every second, so a source is rebuilt only when what it shows has changed.
  let shown: Record<string, unknown[]> = {}
  function draw(id: string, key: unknown[], data: () => GeoJSON.GeoJSON) {
    if (shown[id]?.every((value, i) => value === key[i])) return
    shown[id] = key
    ;(map?.getSource(id) as GeoJSONSource | undefined)?.setData(data())
  }
  $: if (ready) draw('contours', [grid], () => contourData(grid))
  $: if (ready) draw('trail', [lines], () => collection(lines))
  $: if (ready) draw('ahead', [route, s], () => collection([stretch(route, s, route.length)]))
  $: if (ready) draw('track', [track.length, track[track.length - 1]?.length], () =>
    collection(track.map((segment) => segment.map(([x, y]): Point => [x, y]))))
  $: if (ready) draw('back', [backTo && fix?.time], () => collection(fix && backTo ? [[fix.point, backTo]] : []))

  let drawn = { dark, basemap }
  $: if (map && (dark !== drawn.dark || basemap !== drawn.basemap)) {
    drawn = { dark, basemap }
    ready = false
    shown = {}
    map.once('style.load', () => (ready = true))
    map.setStyle(style(dark), { diff: false })
  }

  const padding = () => ({ top: 90, bottom: Math.min(covered + 40, container.clientHeight - 150), left: 40, right: 60 })
  export function fitTrail(instant = false) {
    const all = lines.flat()
    if (!map || !all.length) return
    const xs = all.map((p) => p[0]), ys = all.map((p) => p[1])
    map.fitBounds([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
      { padding: padding(), maxZoom: 16, duration: instant || still() ? 0 : 400, bearing: 0 })
  }
  // Before a hike the whole trail stays in view as the panel over it settles.
  $: if (ready && !following && !leftFollow && mode === 'free' && covered >= 0) fitTrail(true)
  /** The zoom that shows all of the area a rough position could be in. */
  function wholeCircle(at: Fix) {
    const room = Math.min(container.clientWidth, container.clientHeight - covered - 90) / 2 - 20
    return Math.min(15, map!.getZoom() + Math.log2(Math.max(60, room) / accuracyPixels(at, frame)))
  }
  function follow() {
    if (!map || !fix || mode === 'free') return
    map.easeTo({
      center: fix.point, zoom: isRough(fix) ? wholeCircle(fix) : Math.max(15, map.getZoom()),
      bearing: mode === 'heading' && heading !== undefined ? heading : 0,
      offset: [0, -covered / 2 + 30], duration: still() ? 0 : 500,
    })
  }
  $: if (ready && mode !== 'free' && fix && covered >= 0) {
    void heading
    follow()
  }
  function recenter() {
    leftFollow = false
    // A second tap turns the map to face the way the hiker does.
    mode = mode === 'north' && heading !== undefined ? 'heading' : 'north'
    follow()
  }

  type Spot = { x: number; y: number }
  function place(point: Point, _frame: number, reach = 30): Spot | undefined {
    const at = map?.project(point)
    return at && at.x > -reach && at.y > -reach && at.x < container.clientWidth + reach && at.y < container.clientHeight + reach
      ? { x: at.x, y: at.y } : undefined
  }
  function accuracyPixels(at: Fix, _frame: number) {
    if (!map) return 0
    const [mx] = metersPerDegree(at.point[1])
    const a = map.project(at.point), b = map.project([at.point[0] + at.accuracy / mx, at.point[1]])
    return Math.hypot(b.x - a.x, b.y - a.y)
  }
  const icons = { parking: SquareParking, toilet: Toilet, water: Droplet, kiosk: Info }
  const markIcons = { mark: MapPin, photo: Camera, sighting: PawPrint }

  onMount(() => {
    let disposed = false
    Promise.all([import('maplibre-gl'), import('maplibre-gl/dist/maplibre-gl.css')]).then(([{ default: gl }]) => {
      if (disposed) return
      gl.addProtocol(mapScheme, mapProtocol)
      map = new gl.Map({
        container, style: style(dark), center: route.points[0], zoom: 13, minZoom: 8, maxZoom: 18,
        attributionControl: false, pitchWithRotate: false, touchPitch: false, renderWorldCopies: false,
      })
      map.getCanvas().setAttribute('aria-label', 'Trail map with your position')
      map.once('style.load', () => (ready = true))
      map.on('move', () => frame++)
      map.on('movestart', (event) => {
        if (!event.originalEvent) return
        mode = 'free'
        leftFollow = true
      })
      fitTrail(true)
      frame++
    }).catch(() => (failed = true))
    return () => {
      disposed = true
      map?.remove()
      map = undefined
    }
  })
</script>

<div class="trail-map">
  <div class="canvas" bind:this={container}></div>
  {#if failed}<p class="map-problem">The map can’t be drawn on this device. Your position, directions and stats still work.</p>{/if}
  {#if ready}
    {#each facilities as facility}
      {@const at = place(facility.c, frame)}
      {#if at}<span class="map-mark" role="img" aria-label={facilityLabel(facility)} title={facilityLabel(facility)}
          style:left={at.x + 'px'} style:top={at.y + 'px'}>
          <svelte:component this={icons[facility.k]} size={14} />
        </span>{/if}
    {/each}
    {#each waypoints as waypoint (waypoint.id)}
      {@const at = place(waypoint.point, frame)}
      {#if at}<span class="map-mark own" role="img" aria-label={waypoint.label} title={waypoint.label}
          style:left={at.x + 'px'} style:top={at.y + 'px'}>
          <svelte:component this={markIcons[waypoint.kind]} size={14} />
        </span>{/if}
    {/each}
    {#if car}
      {@const at = place(car, frame)}
      {#if at}<span class="map-mark own" role="img" aria-label="Your car" title="Your car"
          style:left={at.x + 'px'} style:top={at.y + 'px'}><CarIcon size={15} /></span>{/if}
    {/if}
    {#if fix}
      {@const radius = accuracyPixels(fix, frame)}
      {@const rough = isRough(fix)}
      {@const at = place(fix.point, frame, Math.max(30, radius))}
      {#if at}
        <span class="hiker" class:rough role="img" aria-label={rough ? 'You are somewhere in this circle' : 'You are here'} style:left={at.x + 'px'} style:top={at.y + 'px'}>
          {#if rough || radius > 14}<i class="reach" style:width={radius * 2 + 'px'} style:height={radius * 2 + 'px'}></i>{/if}
          {#if heading !== undefined && !rough}<i class="cone" style:rotate={heading - (map?.getBearing() ?? 0) + 'deg'}></i>{/if}
          {#if !rough}<i class="dot"></i>{/if}
        </span>
      {/if}
    {/if}
  {/if}
  {#if fix && !failed}
    <button class="recenter" class:on={mode !== 'free'} onclick={recenter}
      aria-label={mode === 'north' && heading !== undefined ? 'Turn the map the way you’re facing' : 'Center the map on you'}
      style:bottom={covered + 14 + 'px'}>
      {#if mode === 'heading'}<Navigation size={21} />{:else}<LocateFixed size={21} />{/if}
    </button>
  {/if}
  <div class="credit" style:bottom={covered + 'px'}>
    © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>{#if basemap}{' · '}<a href="https://openmaptiles.org/">OpenMapTiles</a> · <a href="https://openfreemap.org/">OpenFreeMap</a>{/if}
  </div>
</div>

<style>
  .trail-map, .canvas { position: absolute; inset: 0; overflow: hidden; }
  .map-problem { position: absolute; top: 40%; left: 24px; right: 24px; text-align: center; }
  .map-mark {
    position: absolute;
    display: grid;
    place-items: center;
    width: 26px;
    height: 26px;
    translate: -50% -50%;
    border: 1.5px solid var(--forest);
    border-radius: 8px;
    background: var(--card);
    color: var(--forest);
    pointer-events: none;
  }
  .map-mark.own { border-radius: 50%; border-color: var(--rust); color: var(--rust); }
  .hiker { position: absolute; width: 0; height: 0; pointer-events: none; }
  .hiker i { position: absolute; translate: -50% -50%; }
  .dot { width: 20px; height: 20px; border: 3.5px solid #fff; border-radius: 50%; background: #1f6fd1; box-shadow: 0 1px 5px #0007; }
  .reach { border-radius: 50%; background: #1f6fd12b; border: 1px solid #1f6fd166; }
  .rough .reach { border: 2px dashed #1f6fd1; }
  .cone {
    width: 64px;
    height: 64px;
    background: conic-gradient(from -28deg, #1f6fd199 56deg, transparent 0);
    border-radius: 50%;
    mask: radial-gradient(circle, #000 20%, transparent 70%);
  }
  .recenter {
    position: absolute;
    right: 13px;
    width: 48px;
    height: 48px;
    border: 1.5px solid var(--ink);
    border-radius: 50%;
    background: var(--paper);
    box-shadow: 0 2px 5px #342b1844;
  }
  .recenter.on { color: #1f6fd1; }
  .credit {
    position: absolute;
    left: 0;
    padding: 2px 6px;
    border-radius: 0 7px 0 0;
    background: var(--paper);
    font-size: 10px;
  }
  .credit a { color: inherit; }
</style>
