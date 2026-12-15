<script lang="ts">
  import { onMount, tick } from 'svelte'
  import PawPrint from '@lucide/svelte/icons/paw-print'
  import BookOpen from '@lucide/svelte/icons/book-open'
  import Search from '@lucide/svelte/icons/search'
  import X from '@lucide/svelte/icons/x'
  import AreaLabel from './AreaLabel.svelte'
  import TrailArea from './TrailArea.svelte'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import ArrowRight from '@lucide/svelte/icons/arrow-right'
  import MapPin from '@lucide/svelte/icons/map-pin'
  import Download from '@lucide/svelte/icons/download'
  import Upload from '@lucide/svelte/icons/upload'
  import Info from '@lucide/svelte/icons/info'
  import Mountain from '@lucide/svelte/icons/mountain'
  import Sun from '@lucide/svelte/icons/sun'
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import ChevronUp from '@lucide/svelte/icons/chevron-up'
  import Minus from '@lucide/svelte/icons/minus'
  import Leaf from '@lucide/svelte/icons/leaf'
  import Bird from '@lucide/svelte/icons/bird'
  import Bug from '@lucide/svelte/icons/bug'
  import Turtle from '@lucide/svelte/icons/turtle'
  import Footprints from '@lucide/svelte/icons/footprints'
  import CloudSun from '@lucide/svelte/icons/cloud-sun'
  import WifiOff from '@lucide/svelte/icons/wifi-off'
  import Star from '@lucide/svelte/icons/star'
  import Map from './Map.svelte'
  import Critter from './Critter.svelte'
  import { chooseCritter, type Journey } from './critter'
  import { pilotPhotos } from './wildlife-thumbnails'
  import Badge from './Badge.svelte'
  import Identification from './Identification.svelte'
  import HikeOptions from './HikeOptions.svelte'
  import Welcome from './Welcome.svelte'
  import {
    art,
    bands,
    center,
    dateLabel,
    fold,
    fresh,
    grid,
    localDate,
    minimum,
    months,
    score,
    solar,
    state,
  } from './model'
  import type { Aliases, Box, Guide, Hit, Meta, Point, Posting, Report, ReportSection, Species, Weather } from './model'
  import type { NearbyGroup } from './place-search'
  import { bootstrap, guide, parentTrail, reportsForSpecies, root, sectionReports, taxon } from './data'
  import { reportColor, sectionCountNote, sectionTotals, visitLabel } from './report-sections'
  import {
    commonName, defaultFilter, displayName, filters, inFilter, leads, rankReports, reportCounts, scientificName,
    type Filter, type Ranked,
  } from './species-list'
  import { cancelForecasts, forecast } from './weather'
  import { secondaryLayers } from './features'
  import { clearSavedGuides, download, life, merge, remember, remove, saved, validate } from './storage'
  import type { Entry, Saved } from './storage'

  type Page = 'home' | 'browse' | 'trail' | 'species' | 'life' | 'about' | 'privacy'
  type ScoredReport = Report & { s: Species; value: number; recent?: string | null }
  type Rank = {
    rows: (Posting & { value: number })[]
    matching: string[]
    included: boolean
    occupied: boolean
  }
  type Screen = {
    page: Page
    book?: Guide
    animal?: Species
    nearbyDetail: boolean
    tab: Filter
    scroll: number
    origin?: HTMLElement
    height: number
    view: Box
    query: string
    hikeOptionId: string
  }
  let page: Page = 'home',
    historyStack: Screen[] = []
  let meta: Meta,
    aliases: Aliases = { trail: {}, species: {}, retired: {} }
  let book: Guide | undefined,
    animal: Species | undefined,
    nearbyDetail = false,
    tab: Filter = defaultFilter
  let namedSections: ReportSection[] = [], sectionRequest = 0, showSections = false, revealOnLoad = false
  let hikeOptionId = ''
  let focusedReport: number | undefined, reportHeading: HTMLHeadingElement | undefined
  let map: Map, scroll: HTMLElement, input: HTMLInputElement, panel: HTMLElement, file: HTMLInputElement
  let searchBox: HTMLElement
  let width = window.innerWidth,
    height = window.innerHeight,
    snap = 0
  let view: Box = state,
    now = Date.now(),
    mode: boolean | undefined
  let systemDark = matchMedia('(prefers-color-scheme: dark)').matches
  let offline = !navigator.onLine
  const welcomeKey = 'trailcritters-welcome'
  let showWelcome = true
  let startCenter: Point | undefined
  let welcomeOrigin: HTMLButtonElement | undefined
  let brand: HTMLButtonElement, mobileBrand: HTMLButtonElement
  const externalContentKey = 'trailcritters-external-content'
  let externalContent = true
  try {
    externalContent = localStorage.getItem(externalContentKey) !== 'off'
  } catch {
    // The guide still works when preference storage is unavailable.
  }
  try {
    const preference = localStorage.getItem(welcomeKey)
    if (preference !== null) {
      const point: unknown = JSON.parse(preference)
      if (point === null) showWelcome = false
      else if (Array.isArray(point) && point.length === 2 && point.every(Number.isFinite) &&
        point[0] >= state[0] && point[0] <= state[2] && point[1] >= state[1] && point[1] <= state[3]) {
        startCenter = [point[0], point[1]]
        showWelcome = false
      }
    }
  } catch {
    // A fresh welcome is available when the saved preference can't be read.
  }

  async function finishWelcome(point?: Point) {
    if (point) startCenter = point
    showWelcome = false
    try {
      localStorage.setItem(welcomeKey, JSON.stringify(startCenter ?? null))
    } catch {
      // The selected area still applies to this visit.
    }
    await tick()
    const trigger = welcomeOrigin ?? (mobile ? mobileBrand : brand)
    trigger.focus({ preventScroll: true })
    welcomeOrigin = undefined
  }
  let preferenceMessage = '',
    clearingGuides = false
  let query = '',
    suggesting = false,
    hits: Hit[] = [],
    nearbyTrails: NearbyGroup[] | undefined = [],
    busy = false,
    searchError = false
  let loading = false,
    failed = false,
    failedAction: () => void = initialize
  let bootstrapError = false
  let entries: Entry[] = [],
    recent: Saved[] = [],
    message = '',
    removed: Entry | undefined,
    undoButton: HTMLButtonElement
  let weather: Weather = {},
    waiting = false,
    rank: Rank | undefined,
    ranking = false,
    rankError = false
  let worker: Worker | undefined,
    job = 0,
    lookupToken = 0,
    rankToken = 0,
    nearestToken = 0,
    navigation = 0
  let started = false,
    expanded = false,
    brokenPhoto = false,
    hasBaseline = false
  let firstY = 0,
    restoreFocus = false,
    focusKey = ''
  let journey: Journey | undefined
  $: samplePhotos = import.meta.env.VITE_TRAILCRITTERS_THUMBNAIL_PILOT === '1' && !!meta?.sample ? pilotPhotos : undefined
  $: thumbnailMode = !!meta && (!meta.sample || !!samplePhotos)
  const groupIcons: Record<string, typeof Leaf> = {
    Mammals: PawPrint, Birds: Bird, Insects: Bug, Reptiles: Turtle, Amphibians: Footprints,
  }

  function localMedia(species: Species) {
    return species.media?.url.startsWith('/data/') ? species.media : undefined
  }
  function openResult(
    button: HTMLElement,
    open: () => Promise<void>,
    targetTrail?: { id: string; species?: Species },
  ) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      void open()
      return
    }
    const source = button.querySelector('.art, .wildlife-thumbnail-small')
    const rect = (source ?? button).getBoundingClientRect()
    const origin = { x: rect.left + (source ? rect.width / 2 : 18), y: rect.top + rect.height / 2 }
    const opened = open()
    const token = navigation
    if (targetTrail) {
      journey = { ...origin, kind: chooseCritter(targetTrail.species), trailId: targetTrail.id }
    } else {
      // The species shard carries the taxonomy needed to pick the same tile on both legs.
      void opened.then(() => {
        if (token === navigation && animal && !failed) journey = { ...origin, kind: chooseCritter(animal) }
      })
    }
  }
  function journeyDestination(active: Journey) {
    if (active.trailId) return map?.trailLanding(aliases.trail[active.trailId] ?? active.trailId)
    const target = panel.querySelector('.profile .art, .profile figure img')
    if (!target) return
    const panelHeight = target.closest('.sheet')?.getBoundingClientRect().height
    if (mobile && panelHeight && Math.abs(panelHeight - sheet) > 1) return
    const bounds = target.getBoundingClientRect()
    const x = bounds.left + bounds.width / 2, y = bounds.top + bounds.height / 2
    if (target.contains(document.elementFromPoint(x, y))) return { x, y }
  }
  const pending = new globalThis.Map<number, (response: any) => void>()
  const theme = matchMedia('(prefers-color-scheme: dark)')
  const switchTheme = () => {
    systemDark = theme.matches
    mode = undefined
  }
  const updateTime = () => {
    now = Date.now()
  }
  function schedule() {
    updateTime()
    timer = window.setTimeout(schedule, 60000 - (Date.now() % 60000))
  }
  let timer: number
  async function initialize() {
    bootstrapError = false
    try {
      const response = await bootstrap()
      meta = response.meta
      aliases = response.aliases
      started = true
      if (meta.sample && !offline)
        fetch('/data/baseline.json', { method: 'HEAD' })
          .then((r) => (hasBaseline = r.ok && !!r.headers.get('Content-Type')?.includes('json')))
          .catch(() => {})
    } catch {
      bootstrapError = true
    }
  }
  function connectWorker() {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      pending.get(data.token)?.(data)
      pending.delete(data.token)
    }
    worker.onerror = () => {
      worker?.terminate()
      pending.forEach((fn, token) => fn({ token, error: true }))
      pending.clear()
      worker = undefined
    }
  }
  onMount(() => {
    const viewport = window.visualViewport
    const resizeSearch = () => {
      if (!viewport) return
      const bottom = viewport.offsetTop + viewport.height
      const available = bottom - searchBox.getBoundingClientRect().bottom - 21
      searchBox.style.setProperty('--results-height', Math.max(0, available) + 'px')
    }
    viewport?.addEventListener('resize', resizeSearch)
    viewport?.addEventListener('scroll', resizeSearch)
    resizeSearch()
    initialize()
    refreshList().catch(() => {})
    saved()
      .then((items) => (recent = items))
      .catch(() => {})
    theme.addEventListener('change', switchTheme)
    schedule()
    return () => {
      worker?.terminate()
      clearTimeout(timer)
      cancelForecasts()
      theme.removeEventListener('change', switchTheme)
      viewport?.removeEventListener('resize', resizeSearch)
      viewport?.removeEventListener('scroll', resizeSearch)
    }
  })
  function ask(data: object, callback: (result: any) => void) {
    if (!worker) connectWorker()
    const token = ++job
    pending.set(token, callback)
    worker!.postMessage({ ...data, token, meta: { release: meta.release, manifest: meta.manifest, searchLookup: meta.searchLookup, trailFragments: meta.trailFragments }, view, now, weather })
    return token
  }
  $: mobile = width < 768
  $: sheet = mobile ? (snap === 0 ? 54 : snap === 1 ? Math.round(height * 0.48) : height - 87) : 0
  $: trail = book?.trail
  $: hike = trail?.hike
  $: hikeOption = hike?.options.find((option) => option.id === hikeOptionId)
  $: segmentKeys = [...new Set(hikeOption?.steps.map((step) => step.replace(/^-/, '')))]
  $: hikeView = hike && hikeOption ? {
    id: hike.id,
    name: hike.title + ' · ' + hikeOption.title,
    bounds: hike.bounds,
    lines: segmentKeys.map((key) => hike.segments[key].line),
    shared: hike.segments.shared.line,
    frameLines: Object.values(hike.segments).map((segment) => segment.line),
  } : undefined
  $: sections = hikeView && hike && animal && !nearbyDetail
    ? reportsForSpecies(segmentKeys.flatMap((key) => {
        const report = hike.segments[key].report
        return report ? [report] : []
      }), animal.id)
    : namedSections
  $: reportsOnMap = showSections && sections.length > 0
  $: loadSections(meta, book, page === 'species' && !nearbyDetail ? animal?.id : undefined, revealOnLoad)
  async function loadSections(release: Meta | undefined, selected: Guide | undefined, species: string | undefined, reveal: boolean) {
    const request = ++sectionRequest
    namedSections = []
    showSections = false
    focusedReport = undefined
    if (!release?.sources['Overture Maps'] || selected?.trail.version !== release.release || !species) return
    const result = await sectionReports(release, selected, species).catch(() => [])
    if (request !== sectionRequest) return
    namedSections = result
    if (reveal && result.length) await revealSections()
  }
  async function revealSections() {
    showSections = true
    if (mobile && snap > 1) snap = 1
    await tick()
    scroll.scrollTop = 0
    reportHeading?.focus({ preventScroll: true })
    map?.showReportTerrain()
  }
  function focusReport(index: number) {
    focusedReport = focusedReport === index ? undefined : index
  }
  function chooseHike(id: string) {
    hikeOptionId = id
    focusedReport = undefined
    tick().then(fitTrail)
  }
  $: clock = solar(now, trail?.anchor ?? center(view))
  $: dark = mode ?? (systemDark || clock.dark)
  let forecastVersion = 0
  async function refreshWeather(opened: Guide, time: number) {
    const { anchor } = opened.trail
    if (document.hidden || fresh(weather, anchor, time)) return
    const request = ++forecastVersion
    waiting = true
    const result = await forecast(anchor)
    if (request === forecastVersion && book === opened) {
      waiting = false
      if (result) weather = { ...weather, [grid(anchor)]: result }
    }
  }
  $: if (secondaryLayers && book && !offline && externalContent) refreshWeather(book, now)
  $: if (!book || offline) waiting = false
  $: reading = secondaryLayers && trail && !offline && externalContent ? fresh(weather, trail.anchor, now) : undefined
  function setExternalContent(enabled: boolean, persist = true) {
    externalContent = enabled
    preferenceMessage = ''
    if (!enabled) {
      forecastVersion++
      cancelForecasts()
      weather = {}
      waiting = false
    }
    if (!persist) return
    try {
      localStorage.setItem(externalContentKey, enabled ? 'on' : 'off')
    } catch {
      preferenceMessage = 'This preference applies until you reload this page.'
    }
  }
  function scoreReports(guide: Guide | undefined, rows: (Report & { recent?: string | null })[],
    time: number, weather?: ReturnType<typeof fresh>): ScoredReport[] {
    if (!guide) return []
    const clock = solar(time, guide.trail.anchor)
    return rows.map((row) => {
      const s = guide.taxa[row.species_id]
      return { ...row, s, value: score(row.base, s, guide.trail, time, weather, clock) }
    })
  }
  $: scored = scoreReports(book, book?.trail.rows ?? [], now, reading)
  $: nearbyScored = scoreReports(book, book?.nearby ?? [], now, reading)
  // With a route chosen, the list counts that route's sections. Species
  // without section reports follow under the full named trail.
  $: routeSections = hike && hikeOption
    ? segmentKeys.flatMap((key) => hike.segments[key]?.report ? [hike.segments[key].report!] : [])
    : undefined
  $: trailCounts = reportCounts(book?.trail.rows ?? [], routeSections)
  $: rankedTrail = rankReports(scored, trailCounts)
  $: rankedRest = routeSections
    ? rankReports(scored.filter((row) => !trailCounts.get(row.species_id)), reportCounts(book?.trail.rows ?? []))
    : []
  $: rankedNearby = rankReports(nearbyScored, reportCounts(book?.nearby ?? []))
  $: available = new Set(filters.filter((f) => f.id === 'animals' || f.id === 'all' ||
    [...scored, ...nearbyScored].some((row) => f.match(row.s.group)) ||
    personalReports.some((entry) => book?.taxa[entry.speciesId] && f.match(book.taxa[entry.speciesId].group)))
    .map((f) => f.id))
  $: shown = rankedTrail.filter((row) => inFilter(tab, row.s.group))
  $: shownRest = rankedRest.filter((row) => inFilter(tab, row.s.group))
  $: shownNearby = rankedNearby.filter((row) => inFilter(tab, row.s.group))
  $: hiddenTrail = tab === 'animals' ? [...rankedTrail, ...rankedRest].filter((row) => !leads(row.s.group)).length : 0
  $: hiddenNearby = tab === 'animals' ? rankedNearby.filter((row) => !leads(row.s.group)).length : 0
  $: previous = historyStack.at(-1)
  $: fromSearch =
    page === 'trail' && previous?.page === 'species' && !previous.book
      ? [...rankedTrail, ...rankedRest].find((r) => r.species_id === previous?.animal?.id)
      : undefined
  $: pair = (nearbyDetail ? nearbyScored : scored).find((r) => r.species_id === animal?.id)
  $: trailSightings = new globalThis.Map(entries.filter((entry) => entry.trailId === trail?.id)
    .reverse().map((entry) => [entry.speciesId, entry]))
  $: reportedSpecies = new Set(scored.map((row) => row.species_id))
  $: personalReports = [...trailSightings.values()].filter((entry) => !reportedSpecies.has(entry.speciesId))
  $: shownPersonal = personalReports.filter((entry) => {
    const species = book?.taxa[entry.speciesId]
    return !species || inFilter(tab, species.group)
  })
  $: stamps = new Set(entries.map((e) => e.speciesId))
  $: savedQuery = fold(query)
  $: savedHits = offline && suggesting && savedQuery
    ? recent.filter((g) => fold(g.trail.name).includes(savedQuery))
    : []
  $: needsCatalog = !meta && page !== 'life' && page !== 'privacy' &&
    !(offline && (page === 'home' || page === 'browse' || book))
  $: searchCount = hits.length + (nearbyTrails?.reduce((count, group) => count + group.trails.length, 0) ?? 0)
  $: searchStatus = !suggesting ? ''
    : offline ? (savedHits.length ? `${savedHits.length} saved trails found.` : 'No matching saved trails.')
    : searchError || bootstrapError ? 'Couldn’t load search.'
    : (busy && !searchCount) || !started ? 'Loading search…'
    : searchCount ? `${searchCount} search results.`
    : !nearbyTrails ? 'Couldn’t load city and ZIP search.'
    : nearbyTrails.length ? 'No trails within 25 mi.' : 'No matches'
  $: if (started && suggesting && query.trim() && view && !offline) find(query)
  $: if (started && page === 'species' && animal && !trail && view && now && weather && !offline)
    rankTrails(animal)
  $: if (offline && page === 'home' && mobile) snap = 1
  $: if (meta) document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  $: document.title = ({
    home: 'California field guide',
    browse: 'Explore trails',
    trail: trail?.name ?? 'Trail',
    species: animal ? displayName(animal) : 'Species',
    life: 'Life list',
    about: 'About the data',
    privacy: 'Privacy',
  }[page]) + ' · Trailcritters'
  function find(q: string) {
    busy = true
    searchError = false
    lookupToken = ask({ query: q }, (data) => {
      if (data.token !== lookupToken || !suggesting || q !== query) return
      busy = false
      if (data.error) searchError = true
      else ({ hits, nearby: nearbyTrails } = data.result)
    })
  }
  let returnRow: { id: string; scroll: number } | undefined
  let lastRankView: Box | undefined
  function rankTrails(s: Species) {
    if (view !== lastRankView) rank = undefined
    lastRankView = view
    ranking = true
    rankError = false
    rankToken = ask({ species: s }, (data) => {
      if (data.token !== rankToken || animal !== s) return
      ranking = false
      if (data.error) {
        rankError = true
        rank = undefined
      } else {
        rank = data.result
        if (location.search.includes('lab=1')) {
          tick().then(() => requestAnimationFrame(() => performance.mark('trailcritters-ranked')))
        }
        if (returnRow) {
          const origin = returnRow
          returnRow = undefined
          tick().then(() => {
            scroll.scrollTop = origin.scroll
            const target = panel.querySelector<HTMLElement>('.ranked[data-key="' + CSS.escape(origin.id) + '"]')
            if (target) target.focus({ preventScroll: true })
            else heading()
          })
        }
      }
    })
  }
  function nearest() {
    if (!animal) return
    const old = view
    nearestToken = ask({ species: animal, nearest: true }, (data) => {
      if (data.token !== nearestToken || view !== old || !animal) return
      if (data.error) {
        rankError = true
        return
      }
      const items: Posting[] = data.result
      if (!items.length) return
      const b = items.map((t) => t.bounds)
      snap = mobile ? 1 : 0
      tick().then(() =>
        map.fit([
          Math.min(...b.map((x) => x[0])),
          Math.min(...b.map((x) => x[1])),
          Math.max(...b.map((x) => x[2])),
          Math.max(...b.map((x) => x[3])),
        ]),
      )
    })
  }
  function clearSearch() {
    dismissSearch()
    query = ''
    hits = []
    nearbyTrails = []
  }
  function dismissSearch() {
    suggesting = false
    lookupToken = 0
  }
  function push(next: Page) {
    journey = undefined
    rankError = false
    returnRow = undefined
    historyStack = [
      ...historyStack,
      {
        page,
        book,
        animal,
        nearbyDetail,
        tab,
        scroll: scroll.scrollTop,
        origin: document.activeElement as HTMLElement,
        height: snap,
        view,
        query,
        hikeOptionId,
      },
    ]
    navigation++
    rankToken = 0
    nearestToken = 0
    loading = false
    failed = false
    clearSearch()
    expanded = false
    brokenPhoto = false
    message = ''
    removed = undefined
    page = next
    rank = undefined
    animal = undefined
    nearbyDetail = false
    revealOnLoad = false
    if (next !== 'species') {
      book = undefined
      hikeOptionId = ''
    }
    snap = next === 'home' ? 0 : next === 'browse' || next === 'trail' ? 1 : 2
    scroll.scrollTop = 0
    input.blur()
    heading()
  }
  async function heading() {
    await tick()
    panel.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
  }
  async function skipToGuide(event: MouseEvent) {
    event.preventDefault()
    dismissSearch()
    if (mobile && snap === 0) setSnap(1)
    await tick()
    scroll.focus({ preventScroll: true })
  }
  function back() {
    journey = undefined
    if (suggesting) {
      input.focus({ preventScroll: true })
      dismissSearch()
      return
    }
    const old = historyStack.pop()
    if (!old) return
    historyStack = historyStack
    navigation++
    returnRow =
      old.page === 'species' && !old.book && old.origin?.dataset.key
        ? { id: old.origin.dataset.key, scroll: old.scroll }
        : undefined
    page = old.page
    book = old.book
    hikeOptionId = old.hikeOptionId
    animal = old.animal
    nearbyDetail = old.nearbyDetail
    revealOnLoad = false
    tab = old.tab
    snap = old.height
    loading = false
    failed = false
    expanded = false
    brokenPhoto = false
    message = ''
    removed = undefined
    query = old.query
    suggesting = !!query.trim()
    busy = suggesting
    tick().then(() => {
      if (page === 'home' || page === 'browse' || (page === 'species' && !book)) map?.restore(old.view)
      else if (book) fitTrail()
      scroll.scrollTop = old.scroll
      if (suggesting) {
        focusKey = old.origin?.dataset.key ?? ''
        restoreFocus = true
        input.focus({ preventScroll: true })
      } else if (old.origin?.isConnected) old.origin.focus({ preventScroll: true })
      else {
        const id = old.origin?.dataset.key
        const target = id
          ? panel.querySelector<HTMLElement>('[data-key="' + CSS.escape(id) + '"]')
          : null
        if (target) target.focus({ preventScroll: true })
        else heading()
      }
    })
  }
  function home() {
    journey = undefined
    historyStack = []
    page = 'home'
    navigation++
    book = undefined
    hikeOptionId = ''
    animal = undefined
    revealOnLoad = false
    rank = undefined
    clearSearch()
    snap = 0
    loading = false
    failed = false
    message = ''
    scroll.scrollTop = 0
    tick().then(() => startCenter ? map?.focusArea(startCenter) : map?.fit())
    if (!mobile) heading()
  }
  function fitTrail() {
    if (trail && (!mobile || snap < 2)) map?.fit(hikeView?.bounds ?? trail.bounds)
  }
  function setSnap(value: number) {
    snap = value
    tick().then(() => {
      if (trail) fitTrail()
    })
  }
  function key(event: KeyboardEvent) {
    if (showWelcome) return
    const target = event.target
    if (target instanceof Node && searchBox?.contains(target)) searchKey(event)
    if (!event.defaultPrevented && !event.isComposing && event.key === 'Escape') back()
  }
  function searchKey(event: KeyboardEvent) {
    if (!suggesting || event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.key === 'Escape') {
      event.preventDefault()
      input.focus({ preventScroll: true })
      dismissSearch()
      return
    }
    const buttons = Array.from(panel.querySelectorAll<HTMLButtonElement>('.results button'))
    const active = document.activeElement
    const index = buttons.indexOf(active as HTMLButtonElement)
    if (!buttons.length || (active !== input && index < 0)) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = event.key === 'ArrowDown' ? index + 1 : index - 1
      if (active === input && event.key === 'ArrowUp') buttons.at(-1)?.focus()
      else if (next < 0 || next >= buttons.length) input.focus()
      else buttons[next].focus()
    }
    if (event.key === 'Enter' && active === input && (!busy || offline)) {
      event.preventDefault()
      buttons[0].click()
    }
  }
  async function current<T>(get: (m: Meta) => Promise<T>) {
    try {
      return await get(meta)
    } catch (error) {
      if (!navigator.onLine) throw error
      const latest = await bootstrap()
      if (latest.meta.release === meta.release) throw error
      meta = latest.meta
      aliases = latest.aliases
      return get(meta)
    }
  }
  async function openTrail(id: string, retry = false, featuredSpecies?: string) {
    if (!retry) push('trail')
    const token = ++navigation
    loading = true
    failed = false
    waiting = false
    const cached = recent.find((r) => r.id === id)
    try {
      let opened: Guide
      if (cached && (offline || (cached.trail.version === meta.release && !cached.nearbyFailed))) {
        opened = cached
        map?.prepareRelief(cached.trail.id, cached.trail.version)
      } else if (offline) throw Error()
      else
        opened = await current((m) => {
          const trailId = aliases.trail[id] ?? id
          const data = guide(m, trailId)
          map?.prepareRelief(trailId, m.release)
          return data
        }).catch((error) => {
          if (cached) return cached
          throw error
        })
      if (token !== navigation) return
      book = opened
      loading = false
      if (!retry) tab = defaultFilter
      if (featuredSpecies) await openSpecies(featuredSpecies, true, false, true)
      else heading()
      await tick()
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          if (token === navigation) fitTrail()
        }),
      )
      remember(opened)
        .then(saved)
        .then((items) => (recent = items))
        .catch(() => {})
    } catch {
      if (token === navigation) {
        failed = true
        loading = false
        failedAction = () => openTrail(id, true, featuredSpecies)
      }
    }
  }
  async function openSpecies(id: string, context: boolean | 'nearby' = false, retry = false, reveal = false) {
    if (!retry) push('species')
    nearbyDetail = context === 'nearby'
    if (!context) {
      book = undefined
      hikeOptionId = ''
      snap = 1
    }
    const token = ++navigation
    loading = true
    failed = false
    try {
      const item = book?.taxa[id] ?? (await current((m) => taxon(m, aliases.species[id] ?? id)))
      if (token !== navigation) return
      animal = item
      revealOnLoad = reveal
      loading = false
      heading()
    } catch {
      if (token === navigation) {
        loading = false
        failed = true
        failedAction = () => openSpecies(id, context, true, reveal)
      }
    }
  }
  async function refreshList() {
    entries = (await life()).sort((a, b) => b.localDate.localeCompare(a.localDate))
  }
  function spot(species: Species) {
    if (trail)
      return changeList({
        trailId: trail.id,
        trailName: trail.name,
        speciesId: species.id,
        speciesName: species.name,
        localDate: localDate(Date.now()),
      })
  }
  async function changeList(entry: Entry, deleting = false) {
    try {
      if (deleting) await remove(entry)
      else await merge([entry])
      await refreshList()
      removed = deleting ? entry : undefined
      message = deleting ? 'Sighting removed.' : 'Sighting saved.'
      if (deleting && page === 'life') {
        await tick()
        undoButton?.focus()
      }
    } catch {
      message = 'Could not save this change. Check your device storage.'
    }
  }
  async function forgetGuides() {
    clearingGuides = true
    message = ''
    try {
      await clearSavedGuides()
      recent = []
      message = 'Saved trail guides cleared.'
    } catch {
      message = 'Couldn’t clear saved trail guides.'
    } finally {
      clearingGuides = false
    }
  }
  async function importList() {
    const item = file.files?.[0]
    file.value = ''
    if (!item) return
    removed = undefined
    try {
      if (item.size > 10485760) throw Error('Choose a file up to 10 MiB.')
      const rows = validate(JSON.parse(await item.text()), aliases)
      const added = await merge(rows)
      await refreshList()
      const duplicates = rows.length - added
      message = `${added} added · ${duplicates} ${duplicates === 1 ? 'duplicate' : 'duplicates'}`
    } catch (e) {
      message =
        e instanceof SyntaxError
          ? 'Invalid JSON file.'
          : e instanceof Error
            ? e.message
            : 'Import failed.'
    }
  }
  function handleInput() {
    journey = undefined
    restoreFocus = false
    hits = []
    nearbyTrails = []
    suggesting = !!query.trim()
    busy = suggesting
  }
  $: if (restoreFocus && !busy && searchCount) {
    restoreFocus = false
    tick().then(() =>
      panel
        .querySelector<HTMLElement>('.results button[data-key="' + CSS.escape(focusKey) + '"]')
        ?.focus({ preventScroll: true }),
    )
  }
  function groupEntries(items: Entry[]) {
    const groups = new globalThis.Map<string, Entry[]>()
    for (const entry of items) {
      const group = groups.get(entry.trailId)
      if (group) group.push(entry)
      else groups.set(entry.trailId, [entry])
    }
    return [...groups.values()].sort((a, b) => a[0].trailName.localeCompare(b[0].trailName))
  }
  $: listGroups = groupEntries(entries)
</script>

{#snippet wildlifeThumbnail(url: string)}
  <img data-wildlife-thumbnail src={url} alt="" loading="lazy" decoding="async"
    width="192" height="192" onerror={(event) => event.currentTarget.setAttribute('hidden', '')} />
{/snippet}

{#snippet reportSectionList(onMap: boolean)}
  {@const whole = sectionTotals(trail, animal, sections)}
  <div class="section-reports" class:map-report-key={onMap}>
    <h2>Reports by trail section</h2>
    {#if onMap}<p>Colors mark stretches with reports. {sections.length > 1 ? 'Choose a row to focus that stretch.' : ''}</p>{/if}
    <p class="section-total"><span class="grow">Whole trail{trail ? ' · ' + trail.name : ''}</span>
      <strong>{visitLabel(whole.visits)}</strong></p>
    <ul aria-label="Trail sections">
      {#each sections as section, i}
        {#snippet sectionLabel()}
          <span class="section-number" style:--section-color={reportColor(i)} aria-hidden="true">{i + 1}</span>
          <span class="grow">{section.label}</span><strong>{visitLabel(section.visits)}</strong>
        {/snippet}
        <li>
          {#if onMap && sections.length > 1}
            <button class="report-section-row" aria-pressed={focusedReport === i} onclick={() => focusReport(i)}>
              {@render sectionLabel()}
            </button>
          {:else}{@render sectionLabel()}{/if}
        </li>
      {/each}
    </ul>
    <p class="section-note">{sectionCountNote(whole)}</p>
    {#if !onMap}
      <button class="text-action" onclick={revealSections}><MapPin size={17} /> Show reports on map</button>
    {/if}
  </div>
{/snippet}

{#snippet wildlifeIcon(group: string, size: number)}
  <svelte:component this={groupIcons[group] ?? Leaf} {size} aria-hidden="true" />
{/snippet}

{#snippet speciesArt(species: Species)}
  {@const index = art(species)}
  {@const photo = samplePhotos?.[species.id] ?? localMedia(species)}
  {@const fallback = thumbnailMode && index === 8}
  <span class="art" class:wildlife-thumbnail={!!photo} class:art-placeholder={fallback} aria-hidden="true"
    style:--x={index % 3} style:--y={Math.floor(index / 3)}>
    {#if fallback}{@render wildlifeIcon(species.group, 27)}{/if}
    {#if photo}{@render wildlifeThumbnail(photo.url)}{/if}
  </span>
{/snippet}

{#snippet reportStar()}
  <span class="report-star" title="Meets the guide’s reporting threshold">
    <Star size={14} fill="currentColor" aria-hidden="true" />
    <span class="visually-hidden">Meets the guide’s reporting threshold</span>
  </span>
{/snippet}

{#snippet rankHeading()}
  <div class="rank-head" aria-hidden="true"><span>Species</span><span>Reports</span></div>
{/snippet}

{#snippet reportRow(row: Ranked<ScoredReport>, nearby: boolean)}
  <button class="row animal" data-key={nearby ? 'nearby-' + row.s.id : row.s.id}
    onclick={() => openSpecies(row.s.id, nearby ? 'nearby' : true)}>
    {@render speciesArt(row.s)}
    <span class="grow">
      <strong class:scientific-only={row.scientificOnly}>{row.name}</strong>
      {#if row.recent}<small>Last reported {months[Number(row.recent.slice(5)) - 1].slice(0, 3)} {row.recent.slice(0, 4)}</small>{/if}
      {#if !nearby && trailSightings.has(row.s.id)}
        <small class="stamped">✓ You spotted this {dateLabel(trailSightings.get(row.s.id)!.localDate)}</small>
      {/if}
    </span>
    <span class="report-count">{row.count.toLocaleString()}<span class="visually-hidden">{row.count === 1 ? ' report' : ' reports'}</span></span>
    <ChevronRight size={17} />
  </button>
{/snippet}

{#snippet showQuiet(count: number)}
  {#if count}<button class="text-action quiet-toggle" onclick={() => (tab = 'all')}>
      Show {count} more: bugs, plants & fungi <ChevronDown size={17} />
    </button>{/if}
{/snippet}

<svelte:window
  bind:innerWidth={width}
  bind:innerHeight={height}
  on:keydown={key}
  on:pointerdown={(event) => {
    const target = event.target
    if (suggesting && target instanceof Node && !searchBox?.contains(target)) dismissSearch()
  }}
  on:offline={() => (offline = true)}
  on:online={() => {
    offline = false
    if (!meta) initialize()
  }}
  on:focus={updateTime}
  on:storage={(event) => {
    if (event.key === externalContentKey) setExternalContent(event.newValue !== 'off', false)
  }}
/>
<svelte:document on:visibilitychange={updateTime} />
<div class="app" class:dark>
  <a class="skip-link" href="#field-guide" inert={showWelcome} onclick={skipToGuide}>Skip to field guide</a>
  {#if journey && !failed && !rankError}
    {#key journey}
      <Critter
        {journey}
          destination={() => journey && journeyDestination(journey)}
          waitMs={meta?.sample ? 480 : 1050}
        done={() => (journey = undefined)}
      />
    {/key}
  {/if}
  <div class="guide-panel" bind:this={panel} inert={showWelcome} style:--height={sheet + 'px'}>
    <header>
      <button class="brand" bind:this={brand} onclick={home}>
        <PawPrint size={29} fill="currentColor" strokeWidth={1.5} />Trailcritters
      </button>
      <button class="life" onclick={() => (page === 'life' ? back() : push('life'))}>
        <BookOpen size={19} /> Life list{entries.length ? ' · ' + entries.length : ''}
      </button>
    </header>
    <search
      class="search"
      bind:this={searchBox}
      aria-label="Trail, species and place search"
      onfocusout={(event) => {
        const target = event.relatedTarget
        if (target instanceof Node && !event.currentTarget.contains(target)) dismissSearch()
      }}
    >
      <div class="field">
        <Search size={21} /><input
          bind:this={input}
          placeholder="Trails, species, cities or ZIPs"
          aria-label="Search trails, species, cities or ZIPs"
          bind:value={query}
          oninput={handleInput}
          onfocus={() => (suggesting = !!query.trim())}
          autocomplete="off"
          spellcheck="false"
        />
        {#if query}<button
            aria-label="Clear search"
            onclick={() => {
              clearSearch()
              input.focus()
            }}
          >
            <X size={19} />
          </button>{/if}
      </div>
      {#if suggesting}
        <div class="results">
          {#if offline}
            <p>Offline · Search saved trails</p>
            {#each savedHits as g (g.id)}
              <button
                data-key={g.id}
                    onclick={(event) => openResult(event.currentTarget, () => openTrail(g.id), { id: g.id })}
              >
                {g.trail.name}
              </button>
            {:else}<p>Open this trail online to save it here.</p>{/each}
          {:else if searchError || bootstrapError}<p>Couldn’t load search.</p>
            <button onclick={() => (meta ? find(query) : initialize())}>Retry</button>
          {:else if (busy && !searchCount) || !started}<p>Loading search…</p>
          {:else if nearbyTrails && !nearbyTrails.length && !hits.length}<p>No matches</p>
          {:else}
            {#each nearbyTrails ?? [] as group (group.label)}
              {@const label = 'Trails near ' + group.label}
              <div role="group" aria-label={label}>
                <p class="result-group" aria-hidden="true">{label}</p>
                {#each group.trails as hit (hit.id)}
                  <button data-key={hit.id} onclick={(event) =>
                    openResult(event.currentTarget, () => openTrail(hit.id), { id: hit.id })}>
                    <Mountain size={19} />
                    <span>
                      <strong>{hit.name}</strong>
                      <small><AreaLabel {meta} id={hit.id} area={hit.area}
                        before={hit.miles < 0.1 ? '<0.1 mi' : `~${hit.miles} mi`} /></small>
                    </span><ChevronRight size={17} />
                  </button>
                {:else}<p>No trails within 25 mi.</p>{/each}
              </div>
            {/each}
            {#each ['trail', 'species'] as kind}
              {@const items = hits.filter((h) => h.kind === kind)}
              {#if items.length}
                {@const label = kind === 'trail' ? 'Trails' : 'Species'}
                <div role="group" aria-label={label}>
                  <p class="result-group" aria-hidden="true">{label}</p>
                  {#each items as hit (hit.id)}
                      {@const photo = samplePhotos?.[hit.id]?.url ?? (hit.thumbnail ? root(meta) + hit.thumbnail : undefined)}
                    <button
                      data-key={hit.id}
                        onclick={(event) => openResult(event.currentTarget,
                          () => kind === 'trail' ? openTrail(hit.id) : openSpecies(hit.id),
                            kind === 'trail' ? { id: hit.id } : undefined)}
                    >
                        {#if kind === 'trail'}<Mountain size={19} />
                        {:else if thumbnailMode}
                          <span class="wildlife-thumbnail wildlife-thumbnail-small" aria-hidden="true">
                            {@render wildlifeIcon(hit.group, 19)}
                            {#if photo}{@render wildlifeThumbnail(photo)}{/if}
                          </span>
                        {:else}<Leaf size={19} />{/if}
                      <span>
                        <strong>{hit.name}</strong><small>{#if kind === 'trail'}<AreaLabel {meta} id={hit.id}
                          area={hit.area || hit.group} />{:else}{hit.area || hit.group}{/if}</small>
                      </span><ChevronRight size={17} />
                    </button>
                  {/each}
                </div>
              {/if}
            {/each}
            {#if !nearbyTrails}
              <p>Couldn’t load city and ZIP search.</p>
              <button onclick={() => find(query)}>Retry city and ZIP search</button>
            {/if}
          {/if}
        </div>
      {/if}
      <span class="visually-hidden" role="status">{searchStatus}</span>
    </search>
    {#if page === 'home' && !offline && !suggesting && meta?.featuredReports}
      {@const featured = meta.featuredReports}
      <button class="featured-reports" onclick={() => openTrail(featured.trailId, false, featured.speciesId)}>
        <MapPin size={19} /> <span>See {featured.speciesName} reports on {featured.trailName}</span> <ArrowRight size={16} />
      </button>
    {/if}
    <div class="sheet">
      <div
        class="handle"
        role="group"
        aria-label="Sheet height"
        ontouchstart={(e) => (firstY = e.touches[0].clientY)}
        ontouchend={(e) => {
          const delta = firstY - e.changedTouches[0].clientY
          if (Math.abs(delta) > 24) setSnap(Math.max(0, Math.min(2, snap + Math.sign(delta))))
        }}
      >
        <button class:active={snap === 0} aria-pressed={snap === 0} aria-controls="field-guide" aria-label="Collapse sheet" onclick={() => setSnap(0)}>
          <ChevronDown />
        </button>
        <button class:active={snap === 1} aria-pressed={snap === 1} aria-controls="field-guide" aria-label="Half height" onclick={() => setSnap(1)}>
          <Minus />
        </button>
        <button class:active={snap === 2} aria-pressed={snap === 2} aria-controls="field-guide" aria-label="Full height" onclick={() => setSnap(2)}>
          <ChevronUp />
        </button>
        <button class="mobile-brand" bind:this={mobileBrand} onclick={home}>
          <PawPrint size={18} fill="currentColor" />Trailcritters
        </button>
        <button class="mobile-life" onclick={() => (page === 'life' ? back() : push('life'))}>
          <BookOpen size={18} /> Life list
        </button>
      </div>
      <main id="field-guide" tabindex="-1" bind:this={scroll} inert={mobile && snap === 0}>
        {#if page !== 'home'}<nav>
            <button onclick={back}><ArrowLeft size={18} /> Back</button>
            <button onclick={home} aria-label="Close field guide"><X size={19} /></button>
          </nav>{/if}
        {#if meta?.localReview}<div class="notice">December wildlife review · Selected trails</div>{/if}
        {#if meta?.sample && (page === 'trail' || page === 'species')}
          <div class="notice sample">Sample guide · Simulated sightings</div>
        {/if}
        {#if offline}<div class="notice">
            <WifiOff size={16} /> Offline {book ? ' · ' + dateLabel(book.cutoff) : ''}
          </div>{/if}
        {#if failed || (needsCatalog && bootstrapError)}
          <div class="block">
            <h1 tabindex="-1">
              {offline ? 'Open this trail online to save it here.' : 'Couldn’t load the field guide.'}
            </h1>
            <button class="primary" onclick={failed ? failedAction : initialize}>Retry</button>
          </div>
        {:else if loading || needsCatalog}<div class="block" role="status">
            Loading field guide…
          </div>
        {:else if page === 'home' || page === 'browse'}
          {#if meta?.baseline}<div class="notice">Statewide trail preview · Wildlife pending</div>{/if}
          {#if page === 'home'}<div class="hero">
              <img
                src="/art/valley.webp"
                alt=""
                width="960"
                height="427"
                decoding="async"
              />
            </div>{/if}
          <div class="block explore">
            <div class="heading">
              <h1 tabindex="-1">
                {offline ? 'Saved trails' : page === 'browse' ? 'Explore trails' : 'Featured trails'}
              </h1>
              {#if !offline && page === 'home'}<button
                  class="text-action"
                  onclick={() => push('browse')}
                >
                  {meta.baseline ? 'More' : 'View all'}
                  <ArrowRight size={16} />
                </button>{/if}
            </div>
            {#each offline ? recent.map((g) => g.trail) : page === 'home' ? meta.overview.slice(0, 3) : meta.overview as t, i}
              <button class="row trail-row" data-key={t.id} onclick={() => openTrail(t.id)}>
                <span
                  class="landscape"
                  style:background-position={(i % 2) * 100 + '% ' + (Math.floor(i / 2) % 2) * 100 + '%'}
                ></span>
                <span class="grow">
                  <strong>{t.name}</strong><small><AreaLabel {meta} id={t.id} area={t.area || 'Unavailable'} /></small>
                </span><ChevronRight size={17} />
              </button>
            {:else}<p>Open a trail online to save its field guide here.</p>{/each}
            {#if page === 'home' && meta?.baseline}<a class="catalog-link" href="/">
                Explore sample sightings <ArrowRight size={16} />
              </a>{/if}
            {#if page === 'home' && !offline && meta.sample}
              <h2>Meet the locals</h2>
              <div class="locals">
                {#each [[0, 'Mule Deer'], [1, 'California Quail'], [4, 'California Poppy']] as item}
                    {@const id = 's-' + item[0]}
                    {@const photo = samplePhotos?.[id]}
                  <button
                      data-key={id}
                        onclick={(event) => openResult(event.currentTarget, () => openSpecies(id))}
                  >
                    <span
                      class="art"
                        class:wildlife-thumbnail={!!photo}
                      style:--x={Number(item[0]) % 3}
                      style:--y={Math.floor(Number(item[0]) / 3)}
                      >{#if photo}{@render wildlifeThumbnail(photo.url)}{/if}</span>{item[1]}
                  </button>
                {/each}
              </div>
              {#if hasBaseline}<a class="catalog-link" href="/?catalog=california">
                  Search all California trails <ArrowRight size={16} />
                </a>{/if}
            {/if}
          </div>
        {:else if page === 'trail' && trail && book}
          <div class="hero small">
            <img src="/art/valley.webp" alt="" width="960" height="427" decoding="async" />
          </div>
          <div class="block">
            <h1 tabindex="-1">{trail.name}</h1>
            <TrailArea {meta} id={trail.id} area={trail.area} {externalContent} />
            {#if trail.rich}<strong class="badge"><Leaf size={16} /> Lots of life</strong>{/if}
            {#if hike}<HikeOptions {hike} option={hikeOption} select={chooseHike} />{/if}
            {#if !hikeOption}<div class="facts">
              <div>{trail.mapped_network ? 'Mapped length' : 'Length'}<strong>{(trail.length_m / 1609.344).toFixed(1)} mi</strong></div>
              <div>
                Ascent<strong>
                  {trail.gain_m === null ? 'Unavailable' : Math.round(trail.gain_m / 0.3048) + ' ft'}
                </strong>
              </div>
              <div>Difficulty<strong>{trail.difficulty ?? 'Unavailable'}</strong></div>
            </div>{/if}
            <div class="context"><Sun size={16} /> {months[clock.month]} · {bands[clock.band]}</div>
            {#if secondaryLayers}<div class="context">
              <CloudSun size={16} />
              {reading
                ? Math.round(reading.T) + ' °C · ' + Math.round(reading.W) + ' km/h wind' +
                  (reading.direction == null || !reading.W ? '' : ' from ' +
                    ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(reading.direction / 45) % 8])
                : waiting
                  ? 'Checking weather…'
                  : externalContent ? 'Weather unavailable' : 'Live weather turned off'}
            </div>{/if}
            <div class="context"><Leaf size={16} /> {trail.habitats.join(', ') || 'Unavailable'}</div>
            {#if fromSearch}
              <button
                class="row"
                data-key={'picked-' + fromSearch.s.id}
                onclick={() => openSpecies(fromSearch!.s.id, true)}
              >
                {@render speciesArt(fromSearch.s)}
                <span class="grow">
                  <strong class:scientific-only={fromSearch.scientificOnly}>{fromSearch.name}</strong>
                  <small>{fromSearch.count.toLocaleString()} {fromSearch.count === 1 ? 'report' : 'reports'}{routeSections ? ' on the full named trail' : ''}</small>
                  {#if trailSightings.has(fromSearch.s.id)}<small class="stamped">
                      ✓ You spotted this {dateLabel(trailSightings.get(fromSearch.s.id)!.localDate)}
                    </small>{/if}
                </span><ChevronRight size={17} />
              </button>
              <button class="primary wide" onclick={() => spot(fromSearch!.s)}>
                <PawPrint size={19} />Spotted it!
              </button>
              <div role="status">{message}</div>
            {/if}
            <h2>Field guide</h2>
            <div class="tabs" role="group" aria-label="Show species">
              {#each filters as filter (filter.id)}<button
                  class:active={tab === filter.id}
                  aria-pressed={tab === filter.id}
                  disabled={!available.has(filter.id)}
                  onclick={() => (tab = filter.id)}
                >
                  {filter.label}
                </button>{/each}
            </div>
            <section aria-labelledby="trail-reports-heading" class="report-list">
              <h3 id="trail-reports-heading">{routeSections ? 'Reported along this route' : 'Reported on this trail'}</h3>
              {#if shown.length}
                <p class="report-note">Most reported first. A report is one visit, an observer’s day or a checklist,
                  that recorded the species on this trail.{routeSections ? ' These species were also reported on this route’s sections.' : ''}</p>
                {@render rankHeading()}
              {/if}
              {#each shown as row (row.s.id)}
                {@render reportRow(row, false)}
              {:else}
                {#if !shownPersonal.length}
                  <p>{meta.baseline ? 'Wildlife data pending for the statewide preview.'
                    : !scored.length ? 'No eligible wildlife records yet.'
                    : routeSections ? 'No species in this group have section reports on this route.'
                    : tab === 'animals' ? 'No animal reports on this trail yet.' : 'No trail reports in this group yet.'}</p>
                {/if}
              {/each}
              {#each shownPersonal as entry (entry.speciesId)}
                {@const species = book.taxa[entry.speciesId]}
                <button class="row" data-key={'personal-' + entry.speciesId}
                  onclick={() => openSpecies(entry.speciesId, true)}>
                  <span class="grow">
                    <strong class:scientific-only={species && !commonName(species)}>{species ? displayName(species) : entry.speciesName}</strong>
                    <small class="stamped">✓ You spotted this {dateLabel(entry.localDate)}</small>
                  </span><ChevronRight size={17} />
                </button>
              {/each}
              {#if !rankedRest.length}{@render showQuiet(hiddenTrail)}{/if}
            </section>
            {#if rankedRest.length}
              <section aria-labelledby="rest-reports-heading" class="report-list">
                <h3 id="rest-reports-heading">Also reported on the full named trail</h3>
                <p class="report-note">Not reported on this route’s sections. Counts cover the full named trail.</p>
                {#if shownRest.length}{@render rankHeading()}{/if}
                {#each shownRest as row (row.s.id)}
                  {@render reportRow(row, false)}
                {:else}
                  <p>No other trail reports in this group.</p>
                {/each}
                {@render showQuiet(hiddenTrail)}
              </section>
            {/if}
            {#if book.nearby || book.nearbyFailed}
              <section aria-labelledby="nearby-reports-heading" class="report-list">
                <h3 id="nearby-reports-heading">Reported nearby</h3>
                {#if book.nearbyFailed}
                  <p>Nearby reports are unavailable.</p>
                  {#if !offline}<button class="text-action" onclick={() => openTrail(trail!.id, true)}>Retry nearby reports</button>{/if}
                {:else}
                  <p class="report-note">Off-trail reports from an area about 6 miles across around the trail midpoint, most reported first.</p>
                  {#if shownNearby.length}{@render rankHeading()}{/if}
                  {#each shownNearby as row (row.s.id)}
                    {@render reportRow(row, true)}
                  {:else}
                    <p>{!nearbyScored.length ? 'No nearby reports yet.'
                      : tab === 'animals' ? 'No nearby animal reports yet.' : 'No nearby reports in this group yet.'}</p>
                  {/each}
                  {@render showQuiet(hiddenNearby)}
                {/if}
              </section>
            {/if}
            {#if book.credits.length}<details>
                <summary>Observation credits</summary>{#each book.credits as credit}
                  <a href={credit.url} target="_blank" rel="noreferrer">
                    {credit.creator} · {credit.license}
                  </a>
                {/each}
              </details>{/if}
          </div>
        {:else if page === 'species' && animal}
            {@const photo = samplePhotos?.[animal.id] ?? localMedia(animal)}
          <div class="block detail">
            {#if trail}<small>{nearbyDetail ? 'Reported near ' : ''}{trail.name}</small>{/if}
            {#if hike && !nearbyDetail}<HikeOptions {hike} option={hikeOption} select={chooseHike} details={false} />{/if}
            {#if reportsOnMap}
              <h1 class="report-map-heading" tabindex="-1" bind:this={reportHeading}>{displayName(animal)}</h1>
              {@render reportSectionList(true)}
            {/if}
            <div class="profile">
              {#if photo}
                <figure>
                  {@render speciesArt(animal)}
                  <figcaption><a href={photo.source}>{photo.creator}</a> ·
                    <a href={photo.licenseUrl}>{photo.license}</a> · {photo.modification}</figcaption>
                </figure>
              {:else if externalContent && animal.media && !brokenPhoto}
                <figure>
                  <img src={animal.media.url} alt={displayName(animal)} width="96" height="96"
                    decoding="async" referrerpolicy="no-referrer" onerror={() => (brokenPhoto = true)} />
                  <figcaption>
                    <a href={animal.media.source}>{animal.media.creator}</a> ·
                    <a href={animal.media.licenseUrl}>{animal.media.license}</a>
                    {animal.media.modification}
                  </figcaption>
                </figure>
              {:else}{@render speciesArt(animal)}{/if}
              <div>
                {#if !reportsOnMap}<h1 tabindex="-1" class:scientific-only={!commonName(animal)}>{displayName(animal)}</h1>{/if}
                {#if commonName(animal)}<p class="scientific"><i>{scientificName(animal)}</i></p>{/if}
                {#if nearbyDetail && pair}
                  <span class="report-name">
                    <small>{pair.k.toLocaleString()} nearby {pair.k === 1 ? 'report' : 'reports'}</small>
                    {#if pair.value >= minimum}{@render reportStar()}{/if}
                  </span>
                {:else if pair}<Badge value={pair.value} />{#if pair.few}<small>
                      Few records
                    </small>{/if}{/if}
                {#if trailSightings.has(animal.id)}<div class="stamped">
                    ✓ You spotted this {dateLabel(trailSightings.get(animal.id)!.localDate)}
                  </div>{:else if stamps.has(animal.id)}<div class="stamped">
                    ✓ In your life list
                  </div>{/if}
              </div>
            </div>
            {#if trail}
              {#if sections.length && !reportsOnMap}{@render reportSectionList(false)}{/if}
              {#if hikeOption && !nearbyDetail && !sections.length}<p>No qualifying section reports on this hike.</p>{/if}
              <button class="primary wide" onclick={() => spot(animal!)}>
                <PawPrint size={19} />Spotted it!
              </button>
              <div role="status">{message}</div>
              <Identification species={animal} {trail} />
            {:else}
              <p class="prompt">Choose a trail to log a sighting.</p>
              <button
                class="text-action"
                aria-expanded={expanded}
                onclick={() => (expanded = !expanded)}
              >
                Species details {#if expanded}<ChevronUp size={17} />{:else}<ChevronDown
                    size={17}
                  />{/if}
              </button>
              {#if expanded}<Identification species={animal} />{/if}
              <h2>Trails in view</h2>
              {#if offline && !rank}<p>Trail rankings are available online.</p>
              {:else if rankError}<p>Couldn’t load these trails.</p>
                <button class="primary" onclick={() => rankTrails(animal!)}>Retry</button>
              {:else if !rank || (ranking && !rank.rows.length)}<p role="status">Looking for trails…</p>
              {:else if !rank.occupied}<p>No California trail records</p>
              {:else if !rank.rows.length}<p>No trails with records here</p>
                <button class="primary" onclick={nearest}>Show nearest trails</button>
              {:else}
                <small aria-busy={ranking}>
                  {rank.included ? 'Weather included' : 'Ranked by season and time'}
                </small>
                {#each rank.rows as row (row.id)}
                  <button
                    class="row ranked"
                    data-key={row.id}
                        onclick={(event) => openResult(event.currentTarget, () => openTrail(row.id),
                          { id: row.id, species: animal })}
                  >
                      {#if photo && animal}
                        <span class="wildlife-thumbnail wildlife-thumbnail-small" aria-hidden="true">
                          {@render wildlifeIcon(animal.group, 19)}{@render wildlifeThumbnail(photo.url)}
                        </span>
                      {/if}
                    <span class="grow">
                      <strong>{row.name}</strong><small><AreaLabel {meta} id={row.id} area={row.area} /></small><Badge
                        value={row.value}
                      />{#if row.few}<small>Few records</small>{/if}
                    </span><ChevronRight size={18} />
                  </button>
                {/each}
              {/if}
            {/if}
          </div>
        {:else if page === 'life'}
          <div class="block">
            <h1 tabindex="-1">Life list</h1>
            <p>
              {entries.length
                ? `${stamps.size} species · ${entries.length} ${entries.length === 1 ? 'sighting' : 'sightings'}`
                : 'Choose a species on a trail and tap Spotted it! to save your first sighting on this device.'}
            </p>
            <div class="actions">
              <button onclick={() => file.click()}><Upload size={16} /> Import</button><button
                onclick={() => download(entries)}
              >
                <Download size={16} /> Export
              </button>
            </div>
            <input
              hidden
              type="file"
              accept="application/json,.json"
              bind:this={file}
              onchange={importList}
            />
            <div role="status">{message}</div>
            {#if removed}
              <button
                class="text-action"
                bind:this={undoButton}
                onclick={async () => {
                  await changeList(removed!)
                  if (page === 'life' && !removed) heading()
                }}
              >Undo</button>
            {/if}
            {#each listGroups as list}
              <h2>{list[0].trailName}</h2>
              {#each list as e}
                <div class="row">
                  <span class="grow">
                    <strong>{e.speciesName}</strong><small>{dateLabel(e.localDate)}</small>
                  </span>
                  <button
                    class="text-action"
                    aria-label={'Remove ' + e.speciesName + ' sighting on ' + dateLabel(e.localDate)}
                    onclick={() => changeList(e, true)}
                  >Remove</button>
                </div>
              {/each}
            {/each}
          </div>
        {:else if page === 'privacy'}
          <div class="block">
            <h1 tabindex="-1">Privacy</h1>
            <h2>Third-party content</h2>
            <p id="external-content-description">
              OpenFreeMap supplies basemap details for the area you view.{#if secondaryLayers} Open-Meteo receives rounded
              coordinates for your selected trail. NASA receives tile requests near the terrain you
                open.{/if} Some species profiles load photos from credited third-party providers.
                These providers can see your IP address.
            </p>
            <label class="preference">
              <input
                type="checkbox"
                checked={externalContent}
                aria-describedby="external-content-description"
                onchange={(event) => setExternalContent(event.currentTarget.checked)}
              />
              Load third-party content
            </label>
            <p role="status">{preferenceMessage}</p>
            <h2>Data on this device</h2>
            <p>
              Your sightings and recently opened trail guides stay in this browser. You can export
              or remove sightings in Life list. Downloaded map and terrain files may also stay in
              the browser cache for offline use.
            </p>
            <p>City and ZIP searches are matched in your browser using a downloaded index. If you set a starting area, its approximate map center is saved in this browser.</p>
            <button class="text-action" disabled={clearingGuides} onclick={forgetGuides}>
              Clear saved trail guides
            </button>
            <div role="status">{message}</div>
          </div>
        {:else if page === 'about'}
          <div class="block about">
            <h1 tabindex="-1">About the data</h1>
            {#if meta.sample}<p>
                <strong>Sample release</strong> · The guide uses mapped trails and simulated wildlife
                sightings. Emerald Bay shows the Rubicon Trail around the bay, and Lost Coast shows
                the Punta Gorda section. Some trails include branches or gaps in the source data.
              </p>{/if}
            <p>
              Updated {dateLabel(meta.cutoff)} · {meta.coverage.trails.toLocaleString()} trails · {meta.coverage.species.toLocaleString()}
              species
            </p>
            <p>
              Badges describe how often visitors recorded a species on comparable visits. {secondaryLayers
                ? 'Season, local solar time and available weather affect the order.'
                : 'Season and local solar time affect the order.'} Selective reporting and camera use can
              skew results.
            </p>
            <h3>Wildlife records</h3>
              <a href="https://github.com/grantmickelsen/TrailCritters/releases">California wildlife reports and trail comparisons</a>
              {#if meta.statewideRankings}
                <a download href={root(meta) + meta.statewideRankings}>Download statewide species rankings by observer visits</a>
              {/if}
            <p>{meta.ebird}</p>
            {#if meta.baseline && meta.coverage.rasterTiles}
              <p>
                Terrain coverage is partial. {meta.coverage.withHabitats.toLocaleString()} trails have mapped
                habitats and {meta.coverage.withElevation.toLocaleString()} have ascent estimates. Branches
                and missing readings can prevent an estimate.
              </p>
            {/if}
            {#each meta.dois as doi}<a href={'https://doi.org/' + doi}>GBIF download · {doi}</a>{/each}
            <p>
              <a href="https://doi.org/10.15468/ab3s5x">iNaturalist Research-grade Observations</a> · CC
              BY-NC 4.0. <a href="https://doi.org/10.15468/aomfnb">Cornell Lab eBird</a> · CC BY 4.0.
            </p>
            {#if meta.sources['iNaturalist Taxonomy']}
              <p>English animal names from the <a href="https://www.inaturalist.org/pages/developers#datasets">iNaturalist taxonomy archive</a> ·
                {meta.sources['iNaturalist Taxonomy']}.</p>
            {/if}
            <h3>{secondaryLayers ? 'Map and conditions' : 'Map and terrain'}</h3>
            <p>City and ZIP search uses California places and ZIP Code Tabulation Areas from the
              <a href="https://www.census.gov/geographies/reference-files/time-series/geo/gazetteer-files.2026.html">2026 U.S. Census Gazetteer</a>.
              Distances are approximate straight-line distances from the area’s representative point to each trail’s mapped reference point.</p>
            {#if secondaryLayers}<p>
              Where available, <a href="https://landfire.gov/vegetation">LANDFIRE 2025</a> guides
              plant type, cover and height. NASA EOSDIS <a href="https://www.earthdata.nasa.gov/gibs">GIBS</a>
              provides NOAA-20 VIIRS eight-day greenness and daily snow imagery. Clouds and gaps can
              limit coverage. Seasonal colors and modeled weather fill gaps. Individual plants, rock,
              wind and snow patches are illustrations. Check local trail reports before heading out.
            </p>{:else}<p>
              Plants, rock and seasonal snow on the terrain model are illustrations based on mapped land
              cover. Check local trail reports before heading out.
            </p>{/if}
            <p>
              Map © OpenStreetMap contributors, OpenMapTiles and OpenFreeMap. Overview relief from <a
                href="https://registry.opendata.aws/terrain-tiles/"
              >
                Terrain Tiles
              </a>.{#if secondaryLayers} Weather by <a href="https://open-meteo.com/">Open-Meteo</a> · CC BY 4.0.{/if}
            </p>
            <p>
              Terrain model derived from USGS 3DEP and
              <a href="https://doi.org/10.5281/zenodo.7254221">Zanaga et al. (2022)</a> · © ESA
              WorldCover project 2021. Contains modified Copernicus Sentinel data (2021) processed by
              ESA WorldCover consortium.
              <a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. Relief is stylized
              and routes are projected onto a sampled surface.
            </p>
            <p>
              Trail geometry from USGS National Digital Trails and © OpenStreetMap contributors
              under <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>.
              {#if !meta.sample}Boundaries from the U.S. Census and EPA Level III ecoregions.{/if}
            </p>
            {#if meta.sources['Overture Maps']}
              <p>Section geometry from <a href="https://www.overturemaps.org/">Overture Maps Foundation</a> ·
                {meta.sources['Overture Maps']} · <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>.
                <a download href={root(meta) + meta.manifest}>Download the section data index</a>.</p>
            {/if}
            {#if meta.trailContext}
              <p>Protected-area names, trailhead parking, toilets and water, and gateway towns from
                <a href="https://www.overturemaps.org/">Overture Maps Foundation</a> base and divisions data,
                derived from © OpenStreetMap contributors under
                <a href="https://opendatacommons.org/licenses/odbl/1-0/">ODbL 1.0</a>. A missing icon means
                nothing is mapped, not that nothing is there.</p>
            {/if}
            <details>
              <summary>Download trail database · {meta.database.length} files</summary>
              {#each meta.database as path, i}<a download href={root(meta) + path}>
                  Download trail geometry · {i + 1}
                </a>{/each}
            </details>
            <p>{meta.release} · Scoring v1</p>
            {#each Object.entries(meta.sources) as [key, value]}<small>{key} · {value}</small>{/each}
            <p>
              <a href={root(meta) + 'meta.json'}>Build metadata</a> ·
              <a href="/YoungSerif-LICENSE.txt">Young Serif</a>
              · <a href="/Nunito-LICENSE.txt">Nunito</a>
            </p>
          </div>
        {/if}
        <footer>
            {#if meta}<button onclick={() => (page === 'about' ? back() : push('about'))}>
              <Info size={15} /> About the data
            </button>{/if}
            <button onclick={() => (page === 'privacy' ? back() : push('privacy'))}>Privacy</button>
            {#if page === 'home'}
              <button onclick={(event) => {
                welcomeOrigin = event.currentTarget
                showWelcome = true
              }}>Welcome guide</button>
            {/if}
            {#if meta}<small>
              {meta.sample ? 'Sample · ' : meta.baseline ? 'Trail preview · ' : meta.localReview ? 'Local review · ' : ''}{dateLabel(
                book?.cutoff || meta.cutoff,
              )}{now - Date.parse(meta.cutoff) > 45 * 86400000 ? ' · Over 45 days old' : ''}
            </small>{/if}
          </footer>
      </main>
    </div>
  </div>
  {#if meta || (offline && trail)}
    {#key meta?.release}
      <Map
        bind:this={map}
        {meta}
        {now}
        {reading}
        {dark}
        {offline}
        {externalContent}
        {startCenter}
        covered={showWelcome || (mobile && (snap === 2 || suggesting))}
        selected={trail}
        {hikeView}
        reports={reportsOnMap ? sections : []}
        {focusedReport}
        matching={page === 'species' && !trail ? rank?.matching : undefined}
        {sheet}
        onSelect={async (id) => openTrail(meta && !offline ? await parentTrail(meta, id) : id)}
        onView={(b) => {
          if (b.some((v, i) => v !== view[i])) view = b
        }}
        toggle={() => (mode = !dark)}
      />
    {/key}
  {/if}
  {#if showWelcome}<Welcome onFinish={finishWelcome} />{/if}
</div>
