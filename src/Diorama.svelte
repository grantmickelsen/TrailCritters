<script lang="ts">
  import { onMount } from 'svelte'
  import RotateCcw from '@lucide/svelte/icons/rotate-ccw'
  import RotateCw from '@lucide/svelte/icons/rotate-cw'
  import Plus from '@lucide/svelte/icons/plus'
  import Minus from '@lucide/svelte/icons/minus'
  import Mountain from '@lucide/svelte/icons/mountain'
  import {
    landfire,
    packedFlora,
    satellite,
    satelliteDate,
    type Flora,
    type Satellite,
  } from './observations'
  import type { Meta, Point, Reading, ReportSection, Trail } from './model'
  import { trailFacilities, type Facility } from './context'
  import { spotAt, trailhead, type Spot } from './props'
  import { reportAnchor, reportColor } from './report-sections'
  import { flatGrid, sunlight, terrain, type Grid, type Surface } from './terrain'
  import { readTerrain } from './terrain-data'
  import { draw, initialCamera, type Camera, type TerrainReport } from './project'
  import { secondaryLayers } from './features'

  export let trail: Trail
  export let terrainId: string
  export let shared: Point[] | undefined = undefined
  export let frameLines: Point[][] | undefined = undefined
  export let dark: boolean
  export let sheet: number
  export let now: number
  export let reading: Reading | undefined
  export let offline: boolean
  export let externalContent: boolean
  export let covered: boolean
  export let pendingGrid: Promise<Grid> | undefined = undefined
  export let reports: ReportSection[] = []
  export let focusedReport: number | undefined = undefined
  export let context: Pick<Meta, 'trailContext' | 'trailGuides' | 'release'> | undefined = undefined
  let facilities: Facility[] = []
  // Overture trailhead facilities, for trails from the release they were matched to.
  const facilityRequest = (): Promise<Facility[]> =>
    context && trail.version === context.release
      ? trailFacilities(context, trail.id).catch(() => [])
      : Promise.resolve([])
  let spots: Spot[] = []
  let hover: Spot | undefined
  let flora: Flora | undefined
  let imagery: Satellite | undefined
  let request: AbortController | undefined
  $: date = satelliteDate(now)
  $: if (grid) observe(grid, date, offline, externalContent)
  function observe(data: Grid, day: string, disconnected: boolean, allowSatellite: boolean) {
    // LANDFIRE vegetation and VIIRS greenness and snow are secondary layers.
    if (!secondaryLayers) return
    if (allowSatellite && disconnected && request && imagery?.date === day) return
    request?.abort()
    request = new AbortController()
    const { signal } = request
    if (!allowSatellite || imagery?.date !== day) imagery = undefined
    flora ??= packedFlora(data.flora)
    if (!flora)
      landfire(data.bounds, signal)
        .then((result) => {
          if (!signal.aborted) flora = result
        })
        .catch(() => {})
    if (allowSatellite)
      satellite(data, day, signal)
        .then((result) => {
          if (!signal.aborted) imagery = result
        })
        .catch(() => {})
  }
  $: sources = [
    flora ? 'LANDFIRE 2025' : 'WorldCover 2021',
    imagery?.green ? '8-day greenness' : '',
    imagery?.snow ? 'snow index' : '',
    imagery?.green || imagery?.snow ? 'VIIRS · ' + imagery.date : 'Seasonal colors',
    !secondaryLayers ? '' : reading
      ? 'Weather model · ' +
        new Date(reading.observed ?? reading.at).toLocaleTimeString([], {
          hour: 'numeric',
          minute: '2-digit',
          timeZone: 'America/Los_Angeles',
          timeZoneName: 'short',
        }) +
        (reading.gust != null ? ' · Gusts ' + Math.round(reading.gust) + ' km/h' : '')
      : 'No weather adjustment',
  ]
    .filter(Boolean)
    .join(' · ')
  let canvas: HTMLCanvasElement
  let grid: Grid | undefined
  let unavailable = false
  let origin: { x: number; y: number } | undefined
  const minElevation = Math.PI / 15
  const maxElevation = Math.PI / 2
  const minZoom = 0.5
  const maxZoom = 3
  const zoomStep = 1.25
  let camera = initialCamera
  const pointers = new Map<number, PointerEvent>()
  let dragging = false
  let frame: number
  let paused = false
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  $: sun = sunlight(now, trail.anchor)
  $: sunLabel =
    sun.up > 0
      ? `Sun bearing ${Math.round((sun.bearing * 180) / Math.PI) % 360}°, elevation ${Math.round((sun.altitude * 180) / Math.PI)}°`
      : 'Sun below the horizon'
  $: surface = terrain(grid ?? flatGrid(trail.bounds), trail.lines, dark, sun, {
    now,
    reading,
    flora,
    satellite: imagery,
  }, frameLines)
  $: terrainReports = reports.map((section, index) => ({
    lines: surface.drape(section.lines),
    anchor: surface.place(reportAnchor(section)),
    color: reportColor(index),
  }))
  $: sharedPath = shared ? surface.drape([shared])[0] : undefined
  $: site = facilities.length ? trailhead(facilities, surface, surface.meters) : undefined
  $: facilityNote = site
    ? 'Mapped at the trailhead: ' + [...site.lots, ...site.props].map((item) => item.label).join('; ') + '. '
    : ''
  $: if (canvas) schedule(surface, camera, dragging, paused, covered, terrainReports, focusedReport, sharedPath, site)
  function schedule(
    model: Surface,
    view: Camera,
    dragging: boolean,
    frozen: boolean,
    obscured: boolean,
    reportLines: TerrainReport[],
    focus: number | undefined,
    approach: typeof sharedPath,
    place: typeof site,
  ) {
    cancelAnimationFrame(frame)
    if (document.hidden || obscured) return
    frame = requestAnimationFrame((time) => {
      const scene = draw(canvas, model, view, dragging, reportLines, focus, approach, place)
      origin = scene?.origin
      spots = scene?.spots ?? []
      hover = undefined
      const animate = scene?.animate
      if (!animate) return
      let last = -Infinity
      const tick = (t: number) => {
        if (t - last >= 1000 / 24) {
          animate(frozen || motion.matches ? 0 : t / 1000)
          last = t
        }
        if (!frozen && !motion.matches) frame = requestAnimationFrame(tick)
      }
      tick(time)
    })
  }
  export function landing() {
    const rect = canvas?.getBoundingClientRect()
    if (origin && rect) return { x: rect.left + origin.x, y: rect.top + origin.y }
  }
  function turn(by: number) {
    camera = { ...camera, azimuth: camera.azimuth + (by * Math.PI) / 6 }
  }
  function zoomBy(factor: number) {
    const zoom = Math.max(minZoom, Math.min(maxZoom, camera.zoom * factor))
    if (zoom !== camera.zoom) camera = { ...camera, zoom }
  }
  function zoomWheel(event: WheelEvent) {
    event.preventDefault()
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1
    zoomBy(Math.exp((-event.deltaY * unit) / 450))
  }
  function startDrag(event: PointerEvent) {
    if (event.button !== 0 || pointers.size >= 2) return
    const [active] = pointers.values()
    if (active && (active.pointerType !== 'touch' || event.pointerType !== 'touch')) return
    canvas.setPointerCapture(event.pointerId)
    pointers.set(event.pointerId, event)
    pressed = pointers.size === 1 ? { x: event.clientX, y: event.clientY } : undefined
    dragging = true
  }
  // Name the facility under the pointer, or under a tap.
  function probe(event: PointerEvent) {
    const rect = canvas.getBoundingClientRect()
    const x = event.clientX - rect.left,
      y = event.clientY - rect.top
    const spot = spotAt(spots, x, y)
    // A large lot's label follows the pointer rather than its far-off centre.
    hover = spot?.outline ? { ...spot, x, y, r: 10 } : spot
  }
  let pressed: { x: number; y: number } | undefined
  function moveDrag(event: PointerEvent) {
    const previous = pointers.get(event.pointerId)
    if (!previous) {
      if (event.pointerType === 'mouse') probe(event)
      return
    }
    if (hover) hover = undefined
    pointers.set(event.pointerId, event)
    if (pointers.size === 2) {
      const [first, second] = pointers.values()
      const other = first.pointerId === event.pointerId ? second : first
      const distance = (p: PointerEvent) =>
        Math.max(1, Math.hypot(p.clientX - other.clientX, p.clientY - other.clientY))
      zoomBy(distance(event) / distance(previous))
      return
    }
    const azimuth =
      camera.azimuth -
      ((event.clientX - previous.clientX) * 2 * Math.PI) / Math.max(1, canvas.clientWidth)
    const elevation =
      camera.elevation +
      ((event.clientY - previous.clientY) * Math.PI) / Math.max(300, canvas.clientHeight)
    camera = {
      ...camera,
      azimuth,
      elevation: Math.max(minElevation, Math.min(maxElevation, elevation)),
    }
  }
  function endDrag(event: PointerEvent) {
    if (pressed && event.type === 'pointerup' && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) < 5) {
      probe(event)
    }
    pressed = undefined
    if (pointers.delete(event.pointerId)) dragging = pointers.size > 0
  }
  onMount(() => {
    const abort = new AbortController()
    const terrainData = pendingGrid ?? readTerrain({ id: terrainId, version: trail.version }, abort.signal)
    const found = facilityRequest()
    // Show the terrain and its trailhead together, so props never pop in later.
    terrainData
      .then(async (data) => {
        const items = await found
        if (!abort.signal.aborted) [facilities, grid] = [items, data]
      })
      .catch(() => { if (!abort.signal.aborted) unavailable = true })
    const refresh = () =>
      schedule(surface, camera, dragging, paused, covered, terrainReports, focusedReport, sharedPath, site)
    const observer = new ResizeObserver(refresh)
    canvas.addEventListener('wheel', zoomWheel, { passive: false, signal: abort.signal })
    motion.addEventListener('change', refresh, { signal: abort.signal })
    document.addEventListener('visibilitychange', refresh, { signal: abort.signal })
    observer.observe(canvas)
    return () => {
      request?.abort()
      abort.abort()
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  })
</script>

<section class="diorama" style:bottom={sheet + 'px'} aria-label="3D trail terrain">
  <div class="title">
    <div><Mountain size={17} /> Trail relief</div>
    <h2>{trail.name}</h2>
  </div>
  <canvas
    class="outline"
    bind:this={canvas}
    title={sunLabel}
    aria-label={trail.name +
      ' in 3D. ' +
      (reports.length ? 'Numbered lines mark stretches with wildlife reports. ' : '') +
      facilityNote +
      sunLabel +
      '. Drag to orbit. Pinch, scroll, or use the zoom buttons to zoom.'}
    onpointerdown={startDrag}
    onpointermove={moveDrag}
    onpointerup={endDrag}
    onpointercancel={endDrag}
    onlostpointercapture={endDrag}
    onpointerleave={() => (hover = undefined)}
  ></canvas>
  {#if hover}
    <div class="facility-readout" style:left={canvas.offsetLeft + hover.x + 'px'}
      style:top={canvas.offsetTop + hover.y - hover.r + 'px'} role="status">
      {hover.label}
    </div>
  {/if}
  <div class="controls">
    <div class="control-group rotation">
      <button aria-label="Rotate terrain left" onclick={() => turn(-1)}>
        <RotateCcw size={18} />
      </button>
      <button
        aria-label="Reset terrain view"
        title="Reset terrain view"
        onclick={() => (camera = initialCamera)}
      >
        <svg
          viewBox="0 0 40 40"
          width="38"
          height="38"
          aria-hidden="true"
          style:transform={'rotate(' + camera.azimuth + 'rad)'}
        >
          <text x="20" y="11" text-anchor="middle" fill="currentColor" font-size="11">N</text>
          <path d="M20 13L28 34L20 29L12 34Z" fill="var(--rust)" />
          <path d="M20 13L20 29L12 34Z" fill="currentColor" />
          {#if sun.up > 0}
            <circle
              cx={20 + 17 * Math.sin(sun.bearing)}
              cy={20 - 17 * Math.cos(sun.bearing)}
              r="2.6"
              fill="#ffca46"
              stroke="#aa571c"
            />
          {/if}
        </svg>
      </button>
      <button aria-label="Rotate terrain right" onclick={() => turn(1)}>
        <RotateCw size={18} />
      </button>
    </div>
    <div class="control-group zoom">
      <button
        aria-label="Zoom terrain in"
        title="Zoom terrain in"
        disabled={camera.zoom >= maxZoom}
        onclick={() => zoomBy(zoomStep)}
      >
        <Plus size={18} />
      </button>
      <button
        aria-label="Zoom terrain out"
        title="Zoom terrain out"
        disabled={camera.zoom <= minZoom}
        onclick={() => zoomBy(1 / zoomStep)}
      >
        <Minus size={18} />
      </button>
    </div>
  </div>
  <div class="legend">
    {#if grid}
      {#if reports.length}Numbered stretches · Wildlife reports{:else}<span class="route"></span> Trail{/if}
      <span class="contour"></span>
      {surface.range ? surface.step.toLocaleString() + ' ft contours' : 'Level terrain'}
      {grid.partial ? ' · Interpolated' : ''}
    {:else if unavailable}Elevation unavailable{:else}Loading terrain…{/if}
  </div>
  <small>© OpenStreetMap · USGS 3DEP · ESA WorldCover 2021{#if reports.length || site} · <a href="https://www.overturemaps.org/">Overture Maps</a>{/if}</small>
  {#if grid}
    <details>
      <summary>Scene data</summary>
      <div>
        {sources}
        <label class="preference"><input type="checkbox" bind:checked={paused} /> Pause terrain animation</label>
      </div>
    </details>
  {/if}
</section>

<style>
  .facility-readout {
    position: absolute;
    transform: translate(-50%, calc(-100% - 6px));
    max-width: min(280px, 80%);
    padding: 5px 10px;
    border: 1px solid var(--edge);
    border-radius: 10px;
    background: var(--card);
    box-shadow: 0 3px 12px #35201224;
    font-size: 13px;
    font-weight: 700;
    pointer-events: none;
    z-index: 2;
  }
  .diorama {
    position: absolute;
    inset: 0;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto auto auto;
    justify-items: center;
    background: radial-gradient(ellipse at 50% 39%, var(--card), var(--paper) 68%, var(--soft));
    overflow: hidden;
    padding: 38px 0 10px;
  }
  details {
    position: absolute;
    left: 12px;
    bottom: 10px;
    max-width: min(300px, 72%);
    font-size: 12px;
    border-radius: 12px;
    background: var(--card);
    border: 1px solid var(--edge);
    line-height: 1.5;
  }
  summary {
    padding: 5px 10px;
    font-weight: 800;
    cursor: pointer;
  }
  details div {
    position: absolute;
    bottom: calc(100% + 6px);
    left: 0;
    width: min(268px, 78vw);
    background: var(--card);
    border: 1px solid var(--edge);
    border-radius: 12px;
    padding: 10px 12px;
    box-shadow: 0 3px 14px #35201219;
  }
  details[open] {
    z-index: 1;
  }
  @media (max-width: 640px) {
    details {
      bottom: 47px;
      left: auto;
      right: 8px;
      font-size: 11px;
    }
    summary {
      padding: 5px 7px;
    }
    details div {
      left: auto;
      right: 0;
    }
  }
  .title {
    text-align: center;
    width: calc(100% - 240px);
    align-self: center;
  }
  .title div {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    text-transform: uppercase;
    font-size: 12px;
    letter-spacing: 0.18em;
    font-weight: 900;
    color: var(--rust);
  }
  .title h2 {
    font-size: clamp(23px, 2.6vw, 40px);
    margin: 7px 0 0;
    overflow-wrap: anywhere;
    display: -webkit-box;
    line-clamp: 2;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .diorama canvas {
    position: static;
    width: 100%;
    height: 100%;
    min-height: 0;
    min-width: 0;
    cursor: grab;
    touch-action: none;
    animation: lift 0.46s cubic-bezier(0.2, 0.75, 0.34, 1) both;
  }
  .diorama canvas:active {
    cursor: grabbing;
  }
  @keyframes lift {
    from {
      opacity: 0;
      transform: translateY(18px) scale(0.93);
    }
  }
  .controls {
    display: flex;
    gap: 8px;
  }
  .control-group {
    display: flex;
    align-items: center;
    border: 1px solid var(--edge);
    border-radius: 28px;
    background: var(--card);
    box-shadow: 0 2px 3px #332d1e15;
  }
  .controls button {
    width: 50px;
    touch-action: manipulation;
  }
  .legend {
    display: flex;
    align-items: center;
    gap: 9px;
    margin: 15px 0 8px;
    font-size: 14px;
    font-weight: 800;
  }
  .route,
  .contour {
    width: 26px;
    border-radius: 4px;
  }
  .route {
    border-top: 4px solid #d95629;
    box-shadow: 0 0 0 1px #ffedb9;
  }
  .contour {
    margin-left: 14px;
    border-top: 1.5px solid currentColor;
  }
  small {
    font-size: 11px;
  }
  @media (max-width: 960px), (max-height: 580px) {
    .title {
      display: none;
    }
    .diorama {
      grid-template-rows: minmax(0, 1fr) auto auto auto;
      padding-top: 52px;
    }
  }
  @media (max-width: 767px) {
    .diorama {
      top: 66px;
      padding: 23px 0 4px;
    }
    .controls button {
      width: 46px;
    }
    .legend {
      font-size: 12px;
      margin: 6px 0 3px;
    }
    small {
      font-size: 10px;
    }
  }
  @media (max-width: 767px) and (max-height: 670px) {
    .diorama {
      padding-top: 8px;
    }
    .controls {
      display: contents;
    }
    .control-group {
      position: absolute;
      flex-direction: column;
    }
    .rotation {
      left: 12px;
      bottom: 42px;
    }
    .zoom {
      right: 12px;
      bottom: 78px;
    }
    .diorama canvas {
      width: calc(100% - 94px);
    }
    .diorama {
      grid-template-rows: minmax(0, 1fr) auto auto;
    }
  }
</style>
