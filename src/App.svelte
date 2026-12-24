<script lang="ts">
  // The app shell: bootstrap, search, in-app history, top-level state and
  // the page that is showing. Each page renders in its own component.
  import { onMount, tick } from 'svelte'
  import PawPrint from '@lucide/svelte/icons/paw-print'
  import BookOpen from '@lucide/svelte/icons/book-open'
  import Search from '@lucide/svelte/icons/search'
  import X from '@lucide/svelte/icons/x'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import Info from '@lucide/svelte/icons/info'
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import ChevronUp from '@lucide/svelte/icons/chevron-up'
  import Minus from '@lucide/svelte/icons/minus'
  import WifiOff from '@lucide/svelte/icons/wifi-off'
  import Map from './Map.svelte'
  import Critter from './Critter.svelte'
  import Welcome from './Welcome.svelte'
  import SearchResults from './SearchResults.svelte'
  import HomePage from './HomePage.svelte'
  import AreaTrails from './AreaTrails.svelte'
  import TrailPage from './TrailPage.svelte'
  import SpeciesPage from './SpeciesPage.svelte'
  import LifeList from './LifeList.svelte'
  import PrivacyPage from './PrivacyPage.svelte'
  import AboutPage from './AboutPage.svelte'
  import { chooseCritter, type Journey } from './critter'
  import { center, dateLabel, fold, fresh, grid, localDate, solar, state } from './model'
  import type { Aliases, Box, Guide, Hit, Meta, Point, Posting, ReportSection, Species, Trail, Weather } from './model'
  import type { NearbyGroup } from './place-search'
  import { bootstrap, guide, loadAliases, loadGuideNearby, MissingRecord, parentTrail, reportsForSpecies, sectionReports, taxon, withAlias } from './data'
  import { defaultFilter, displayName, type Filter } from './species-list'
  import { chooseSighting } from './featured-sighting'
  import DiscoverFilters from './DiscoverFilters.svelte'
  import { discoveryReader, pickHikes, type AnimalGroup, type Discovery } from './discover'
  import { cancelForecasts, forecast } from './weather'
  import { clearSavedGuides, life, merge, remember, remove, saved, validate } from './storage'
  import type { Entry, Saved } from './storage'
  import { allPacks } from './on-trail/hike-store'
  import { secondaryLayers } from './features'
  import {
    pageTitles, parseRoute, routePath, savedStart, scoreReports, searchStatus as statusText, unionBounds,
    type AreaList, type Page, type Rank, type Route, type Screen,
  } from './app-helpers'

  let page: Page = 'home',
    historyStack: Screen[] = []
  let meta: Meta,
    aliases: Aliases = { trail: {}, species: {}, retired: {} }
  let book: Guide | undefined,
    animal: Species | undefined,
    nearbyDetail = false,
    tab: Filter = defaultFilter
  let loadingNearby: Guide | undefined
  let namedSections: ReportSection[] = [], sectionRequest = 0, showSections = false, revealOnLoad = false
  let hikeOptionId = ''
  let area: AreaList | undefined
  // An area opened from its link: frame it once the map component exists.
  let areaToFit: Box | undefined
  $: if (map && areaToFit) {
    const box = areaToFit
    areaToFit = undefined
    tick().then(() => map?.fit(box, true))
  }
  let focusedReport: number | undefined, reportHeading: HTMLHeadingElement | undefined
  let map: Map, scroll: HTMLElement, input: HTMLInputElement, panel: HTMLElement
  let searchBox: HTMLElement
  let width = window.innerWidth,
    height = window.innerHeight,
    // Phones open home at half height so the featured sighting and trails show beside the map, not a closed bar.
    snap = window.innerWidth < 768 ? 1 : 0
  let view: Box = state,
    now = Date.now(),
    mode: boolean | undefined
  let systemDark = matchMedia('(prefers-color-scheme: dark)').matches
  let offline = !navigator.onLine
  const welcomeKey = 'trailcritters-welcome'
  // A shared link opens straight to what it names; the welcome waits for a visit to the home page.
  const startRoute = parseRoute(location.pathname)
  let showWelcome = location.pathname === '/'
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
    const start = savedStart(localStorage.getItem(welcomeKey))
    if (start !== undefined) {
      if (start) {
        startCenter = start
      }
      showWelcome = false
    }
  } catch {
    // A fresh welcome is available when the saved preference can't be read.
  }

  async function finishWelcome(point?: Point) {
    if (point) {
      startCenter = point
    }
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
    failed: boolean | 'missing' = false,
    failedAction: () => void = initialize
  let bootstrapError = false
  let entries: Entry[] = [],
    recent: Saved[] = [],
    message = '',
    removed: Entry | undefined,
    undoButton: HTMLButtonElement | undefined
  let savedGuidesReady: Promise<void> | undefined
  // On Trail mode loads apart from the field guide. Recording goes on while it is closed.
  let OnTrailMode: typeof import('./on-trail/OnTrailMode.svelte').default | undefined
  let onTrail = false, hiking = false, docked = false, trailOrigin: HTMLElement | undefined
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
  // The home map's day hikes, led by the animals each is known for.
  let discovery: Discovery | undefined, discoverRequest = 0
  let month = new Date().getMonth(), animalGroup: AnimalGroup = 'all'
  let previewed: string | undefined
  $: thumbnailMode = !!meta && !meta.sample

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
  const openTrailResult = (button: HTMLElement, id: string) => openResult(button, () => openTrail(id), { id })
  const openSpeciesResult = (button: HTMLElement, id: string) => openResult(button, () => openSpecies(id))
  const openRankedTrail = (button: HTMLElement, id: string) =>
    openResult(button, () => openTrail(id), { id, species: animal })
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
      const firstStart = !started
      started = true
      if (firstStart) openStartRoute()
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
    savedGuidesReady = refreshSaved().catch(() => {})
    // Loaded early so a hike the last visit left unfinished is offered again.
    loadOnTrail().catch(() => {})
    initialize()
    refreshList().catch(() => {})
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
  /** Recently opened guides, and those of trails downloaded for offline. */
  async function refreshSaved() {
    const [opened, packs] = await Promise.all([saved(), allPacks().catch(() => [])])
    const known = new Set(opened.map((item) => item.id))
    recent = [...opened, ...packs.filter((pack) => !known.has(pack.id))
      .map((pack) => ({ ...pack.guide, id: pack.id, opened: pack.savedAt }))]
  }
  async function loadOnTrail() {
    OnTrailMode ??= (await import('./on-trail/OnTrailMode.svelte')).default
  }
  async function enterOnTrail() {
    try {
      await loadOnTrail()
    } catch {
      message = 'Couldn’t open On Trail mode. Check your connection.'
      return
    }
    if (onTrail) return
    trailOrigin = document.activeElement as HTMLElement
    onTrail = true
    // An entry of its own, so the phone's Back button returns to the field guide.
    history.pushState({ tc: historyStack.length, onTrail: true }, '', location.href)
  }
  async function findGuide(id: string) {
    await savedGuidesReady
    return recent.find((item) => item.id === id) ?? current((m) => guide(m, id))
  }
  async function spotOnTrail(at: Trail, species: Species) {
    try {
      await merge([{
        trailId: at.id, trailName: at.name, speciesId: species.id, speciesName: species.name, localDate: localDate(Date.now()),
      }])
      await refreshList()
      return true
    } catch {
      return false
    }
  }
  function ask(data: object, callback: (result: any) => void) {
    if (!worker) connectWorker()
    const token = ++job
    pending.set(token, callback)
    worker!.postMessage({ ...data, token, meta: {
      release: meta.release, manifest: meta.manifest, manifestParts: meta.manifestParts, manifestKinds: meta.manifestKinds,
      searchIndex: meta.searchIndex, trailFragments: meta.trailFragments,
    }, view, now, weather })
    return token
  }
  $: mobile = width < 768
  $: discoverHikes = meta?.discover?.startsWith('/discover-v1/' + meta.release + '/')
    ? discoveryReader({ release: meta.release, discover: meta.discover }) : undefined
  $: exploring = !offline && (page === 'home' || page === 'browse' || page === 'area')
  $: if (exploring && discoverHikes) readDiscovery(discoverHikes, view)
  async function readDiscovery(read: ReturnType<typeof discoveryReader>, box: Box) {
    const request = ++discoverRequest
    // Without this data the home page keeps its featured trails and the map its pins.
    const found = await read(box).catch(() => undefined)
    if (request === discoverRequest && (found || !discovery)) discovery = found
  }
  $: picks = exploring && discovery ? pickHikes(discovery.hikes, view, month, page === 'home' ? animalGroup : 'all') : undefined
  $: listing = page === 'home' && !!picks
  $: if (!picks) previewed = undefined
  /** On phones a tapped badge opens its preview in the sheet, so bring the sheet up. */
  function previewHike(id: string | undefined) {
    previewed = id
    if (!id || !mobile) return
    if (snap === 0) snap = 1
    if (scroll) scroll.scrollTop = 0
  }
  // Known before the hikes load, so the first map view already leaves room for the filters.
  $: discovering = page === 'home' && !offline && !!discoverHikes
  $: mapInset = mobile && discovering ? 124 : 68
  $: sheet = mobile ? (snap === 0 ? 54 : snap === 1 ? Math.round(height * (discovering ? 0.42 : 0.48)) : height - 87) : 0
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
  // The open species' report on this trail, or nearby, scored for the badge.
  $: pair = book && animal
    ? scoreReports(book, ((nearbyDetail ? book.nearby : book.trail.rows) ?? [])
      .filter((row) => row.species_id === animal!.id), now, reading)[0]
    : undefined
  $: previous = historyStack.at(-1)
  $: pickedSpeciesId = page === 'trail' && previous?.page === 'species' && !previous.book
    ? previous.animal?.id
    : undefined
  $: trailSightings = new globalThis.Map(entries.filter((entry) => entry.trailId === trail?.id)
    .reverse().map((entry) => [entry.speciesId, entry]))
  $: stamps = new Set(entries.map((e) => e.speciesId))
  $: savedQuery = fold(query)
  $: savedHits = offline && suggesting && savedQuery
    ? recent.filter((g) => fold(g.trail.name).includes(savedQuery))
    : []
  $: needsCatalog = !meta && page !== 'life' && page !== 'hikes' && page !== 'privacy' &&
    !(offline && (page === 'home' || page === 'browse' || book))
  $: searchCount = hits.length + (nearbyTrails?.reduce((count, group) => count + group.trails.length, 0) ?? 0)
  $: searchFailed = searchError || bootstrapError
  $: searchLoading = (busy && !searchCount) || !started
  $: searchStatus = statusText({
    suggesting, offline, saved: savedHits.length, failed: searchFailed, loading: searchLoading,
    count: searchCount, placesFailed: !nearbyTrails, places: nearbyTrails?.length ?? 0,
  })
  $: if (started && suggesting && query.trim() && view && !offline) find(query)
  $: if (started && page === 'species' && animal && !trail && view && now && weather && !offline)
    rankTrails(animal)
  $: if (offline && page === 'home' && mobile) snap = 1
  $: if (meta) document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  $: document.title = (page === 'trail' ? trail?.name ?? pageTitles.trail
    : page === 'species' ? (animal ? displayName(animal) : pageTitles.species)
    : pageTitles[page]) + ' · Trailcritters'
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
      snap = mobile ? 1 : 0
      tick().then(() => map.fit(unionBounds(items.map((t) => t.bounds))))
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
  // Each screen pushes one browser history entry whose state records its depth
  // in historyStack, so browser Back and Forward walk the same history as the
  // in-app Back button. Restoring from the URL opens screens without pushing.
  let restoring = false
  const withSearch = (path: string) => path + location.search
  function quietly<T>(open: () => T) {
    restoring = true
    try {
      return open()
    } finally {
      restoring = false
    }
  }
  function screenRoute(screen: Pick<Screen, 'page' | 'book' | 'animal' | 'nearbyDetail' | 'area'>): Route {
    return {
      page: screen.page,
      area: screen.page === 'area' ? screen.area?.box : undefined,
      trail: screen.book?.trail.id,
      species: screen.page === 'species' ? screen.animal?.id : undefined,
      nearby: screen.page === 'species' && screen.book ? screen.nearbyDetail : undefined,
    }
  }
  function openStartRoute() {
    if (!startRoute || startRoute.page === 'home') {
      history.replaceState({ tc: 0 }, '', withSearch('/'))
      return
    }
    // Back from a shared link lands on the home page rather than leaving the site.
    history.replaceState({ tc: 0 }, '', withSearch('/'))
    void openRoute(startRoute)
  }
  async function openRoute(route: Route, quiet = false) {
    const run = <T>(open: () => T) => (quiet ? quietly(open) : open())
    if (route.page === 'home') run(home)
    else if (route.trail) {
      await run(() => openTrail(route.trail!))
      if (route.nearby && book?.nearbyPath) await showNearby()
      if (route.species && book) await run(() => openSpecies(route.species!, route.nearby ? 'nearby' : true))
    } else if (route.species) await run(() => openSpecies(route.species!))
    else if (route.page === 'area' && route.area) {
      run(() => searchArea(route.area!))
      areaToFit = route.area
    }
    else run(() => push(route.page))
  }
  function popState(event: PopStateEvent) {
    const depth = typeof event.state?.tc === 'number' ? event.state.tc : 0
    // On Trail mode opens and closes over the current screen.
    if (depth === historyStack.length &&
      routePath(screenRoute({ page, book, animal, nearbyDetail, area })) === location.pathname) {
      const wasOpen = onTrail
      onTrail = !!event.state?.onTrail && !!OnTrailMode && (hiking || !!book)
      if (wasOpen && !onTrail) {
        tick().then(() => {
          if (trailOrigin?.isConnected) trailOrigin.focus({ preventScroll: true })
          else heading()
        })
      }
      return
    }
    onTrail = false
    if (!started) return
    const target = historyStack[depth]
    if (target && routePath(screenRoute(target)) === location.pathname) {
      historyStack = historyStack.slice(0, depth + 1)
      suggesting = false
      back()
      return
    }
    // Forward, or a history entry this visit can no longer restore: open it from its URL.
    void openRoute(parseRoute(location.pathname) ?? { page: 'home' }, true).finally(() => {
      history.replaceState({ tc: historyStack.length }, '', location.href)
    })
  }
  /** The Back button and Escape: browser history drives the in-app stack. */
  function goBack() {
    if (suggesting || !historyStack.length) back()
    else history.back()
  }
  function push(next: Page, route: Route = { page: next }) {
    if (!restoring) history.pushState({ tc: historyStack.length + 1 }, '', withSearch(routePath(route)))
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
        area,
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
    snap = next === 'home' || next === 'browse' || next === 'area' || next === 'trail' ? 1 : 2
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
    area = old.area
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
      if (page === 'home' || page === 'browse' || page === 'area' || (page === 'species' && !book)) map?.restore(old.view)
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
  /** "Search this area": list recommended trails in the map's current box. */
  function searchArea(box: Box) {
    const route: Route = { page: 'area', area: box }
    // A new search from the list replaces it, so Back returns to where the search began.
    if (page === 'area' && historyStack.length) {
      if (!restoring) history.replaceState(history.state, '', withSearch(routePath(route)))
    } else push('area', route)
    loadArea(box)
  }
  function loadArea(box: Box) {
    const target: AreaList = { box }
    area = target
    ask({ area: box }, (data) => {
      if (area !== target) return
      area = data.error ? { box, failed: true } : { box, trails: data.result }
    })
  }
  function home() {
    journey = undefined
    if (!restoring && (historyStack.length || location.pathname !== '/'))
      history.pushState({ tc: 0 }, '', withSearch('/'))
    historyStack = []
    page = 'home'
    navigation++
    book = undefined
    hikeOptionId = ''
    animal = undefined
    revealOnLoad = false
    rank = undefined
    clearSearch()
    snap = 1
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
    if (showWelcome || onTrail) return
    const target = event.target
    if (target instanceof Node && searchBox?.contains(target)) searchKey(event)
    if (!event.defaultPrevented && !event.isComposing && event.key === 'Escape') goBack()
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
      return get(meta)
    }
  }
  async function openTrail(id: string, retry = false, featuredSpecies?: string) {
    if (!retry) push('trail', { page: 'trail', trail: id })
    const token = ++navigation
    loading = true
    failed = false
    waiting = false
    if (offline) await savedGuidesReady
    if (token !== navigation) return
    const cached = recent.find((r) => r.id === id)
    try {
      let opened: Guide
      if (cached && (offline || (cached.trail.version === meta.release && !cached.nearbyFailed))) {
        opened = cached
        map?.prepareRelief(cached.trail.id, cached.trail.version)
      } else if (offline) throw Error()
      else
        opened = await current((m) => withAlias(m, 'trail', id, (trailId) => {
          const data = guide(m, trailId)
          map?.prepareRelief(trailId, m.release)
          return data
        })).catch((error) => {
          if (cached) return cached
          throw error
        })
      if (token !== navigation) return
      book = opened
      loading = false
      // Aliased and retired trail ids settle on the id the release uses now.
      if (opened.trail.id !== id && location.pathname === routePath({ page: 'trail', trail: id }))
        history.replaceState(history.state, '', withSearch(routePath({ page: 'trail', trail: opened.trail.id })))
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
        .then(refreshSaved)
        .catch(() => {})
      // On trails without records of their own the nearby reports are the guide.
      if (!opened.trail.rows.length && opened.nearbyPath && book === opened) void showNearby()
    } catch (error) {
      if (token === navigation) {
        failed = error instanceof MissingRecord ? 'missing' : true
        loading = false
        failedAction = () => openTrail(id, true, featuredSpecies)
      }
    }
  }
  async function showNearby() {
    const selected = book
    if (!selected?.nearbyPath || loadingNearby === selected || offline) return
    loadingNearby = selected
    try {
      const updated = await loadGuideNearby(selected)
      if (book === selected) book = updated
      await remember(updated)
      await refreshSaved()
    } catch {
      if (book === selected) book = { ...selected, nearbyFailed: true }
    } finally {
      if (loadingNearby === selected) loadingNearby = undefined
    }
  }
  async function openSpecies(id: string, context: boolean | 'nearby' = false, retry = false, reveal = false) {
    if (!retry)
      push('species', context && book
        ? { page: 'species', trail: book.trail.id, species: id, nearby: context === 'nearby' }
        : { page: 'species', species: id })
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
      const item = book?.taxa[id] ?? (await current((m) => withAlias(m, 'species', id, async (speciesId) => {
        const found = await taxon(m, speciesId)
        if (!found) throw new MissingRecord('species ' + speciesId)
        return found
      })))
      if (token !== navigation) return
      animal = item
      revealOnLoad = reveal
      loading = false
      heading()
    } catch (error) {
      if (token === navigation) {
        loading = false
        failed = error instanceof MissingRecord ? 'missing' : true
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
  async function undoRemove() {
    await changeList(removed!)
    if (page === 'life' && !removed) heading()
  }
  async function forgetGuides() {
    clearingGuides = true
    message = ''
    try {
      await clearSavedGuides()
      await refreshSaved()
      message = 'Saved trail guides cleared.'
    } catch {
      message = 'Couldn’t clear saved trail guides.'
    } finally {
      clearingGuides = false
    }
  }
  async function importList(item: File) {
    removed = undefined
    try {
      if (item.size > 10485760) throw Error('Choose a file up to 10 MiB.')
      const rows = validate(JSON.parse(await item.text()), aliases = await loadAliases(meta))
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
</script>

<svelte:window
  bind:innerWidth={width}
  bind:innerHeight={height}
  on:keydown={key}
  on:popstate={popState}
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
<div class="app" class:dark class:docked class:listing>
  <a class="skip-link" href="#field-guide" inert={showWelcome || onTrail} onclick={skipToGuide}>Skip to field guide</a>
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
  <div class="guide-panel" bind:this={panel} inert={showWelcome || onTrail} style:--height={sheet + 'px'}>
    <header>
      <button class="brand" bind:this={brand} onclick={home}>
        <PawPrint size={29} fill="currentColor" strokeWidth={1.5} />Trailcritters
      </button>
      <button class="life" onclick={() => (page === 'life' ? goBack() : push('life'))}>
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
        <SearchResults {meta} {offline} {savedHits} failed={searchFailed} loading={searchLoading}
          empty={!!nearbyTrails && !nearbyTrails.length && !hits.length} {hits} {nearbyTrails}
          {thumbnailMode} openTrail={openTrailResult} openSpecies={openSpeciesResult}
          retry={() => (meta ? find(query) : initialize())} retryPlaces={() => find(query)} />
      {/if}
      <span class="visually-hidden" role="status">{searchStatus}</span>
    </search>
    {#if listing}<DiscoverFilters bind:month bind:group={animalGroup} compact={mobile} />{/if}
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
        <button class="mobile-life" onclick={() => (page === 'life' ? goBack() : push('life'))}>
          <BookOpen size={18} /> Life list
        </button>
      </div>
      <main id="field-guide" tabindex="-1" bind:this={scroll} inert={mobile && snap === 0}>
        {#if page !== 'home'}<nav>
            <button onclick={goBack}><ArrowLeft size={18} /> Back</button>
            <button onclick={home} aria-label="Close field guide"><X size={19} /></button>
          </nav>{/if}
        {#if meta?.localReview}<div class="notice">December wildlife review · Selected trails</div>{/if}
        {#if meta?.sample && (page === 'trail' || page === 'species')}
          <div class="notice sample">Sample guide · Simulated sightings</div>
        {/if}
        {#if offline}<div class="notice">
            <WifiOff size={16} /> Offline {book ? ' · ' + dateLabel(book.cutoff) : ''}
          </div>{/if}
        {#if failed === 'missing'}
          <div class="block">
            <h1 tabindex="-1">
              {page === 'species' ? 'This species isn’t' : 'This trail isn’t'} in the current field guide.
            </h1>
            <p>The link may be mistyped, or the entry was removed in a newer release.</p>
            <button class="primary" onclick={home}>Go to the home page</button>
          </div>
        {:else if failed || (needsCatalog && bootstrapError)}
          <div class="block">
            <h1 tabindex="-1">
              {offline ? 'Open this trail online to save it here.' : 'Couldn’t load the field guide.'}
            </h1>
            <button class="primary" onclick={failed ? failedAction : initialize}>Retry</button>
          </div>
        {:else if loading || needsCatalog}<div class="block" role="status">
            Loading field guide…
          </div>
        {:else if page === 'area'}
          <AreaTrails {meta} list={area} openTrail={(id) => openTrail(id)} retry={() => area && loadArea(area.box)} />
        {:else if page === 'home' || page === 'browse'}
          <HomePage {page} {meta} {offline} {recent} {hasBaseline} browse={() => push('browse')}
            sighting={offline ? undefined : chooseSighting(meta?.featuredSightings, now, startCenter)}
            openSighting={(trailId, speciesId) => openTrail(trailId, false, speciesId)}
            openTrail={(id) => openTrail(id)} openSpecies={openSpeciesResult}
            {picks} statewide={!!discovery?.statewide} {month} {mobile} {previewed} preview={previewHike}
            showAll={() => {
              animalGroup = 'all'
              map?.fit()
            }} />
        {:else if page === 'trail' && trail && book}
          <TrailPage {meta} {book} {hike} {hikeOption} {segmentKeys} {chooseHike} {externalContent} {offline} {now}
            {clock} {reading} {waiting} {tab} setTab={(id) => (tab = id)} {trailSightings} {pickedSpeciesId} {message}
            {thumbnailMode} openSpecies={(id, context) => openSpecies(id, context)}
            nearbyLoading={loadingNearby === book}
            retryNearby={() => book?.nearbyPath ? showNearby() : openTrail(trail!.id, true)} {spot}
            startHike={enterOnTrail} {hiking} onSaved={() => void refreshSaved().catch(() => {})} />
        {:else if page === 'species' && animal}
          <SpeciesPage {meta} {animal} {trail} {hike} {hikeOption} {chooseHike} {nearbyDetail} {pair} {sections}
            {reportsOnMap} {focusedReport} {focusReport} {revealSections} bind:reportHeading {externalContent}
            bind:brokenPhoto bind:expanded {trailSightings} inLifeList={stamps.has(animal.id)} {message} {spot}
            {thumbnailMode} {offline} {rank} {ranking} {rankError} {rankTrails} {nearest}
            openTrail={openRankedTrail} />
        {:else if page === 'life'}
          <LifeList {entries} {message} {removed} bind:undoButton importFile={importList}
            remove={(entry) => changeList(entry, true)} undo={undoRemove} openHikes={() => push('hikes')} />
        {:else if page === 'hikes'}
          {#await import('./on-trail/HikesPage.svelte') then { default: HikesPage }}
            <HikesPage openTrail={(id) => openTrail(id)} onSaved={refreshSaved} />
          {:catch}<div class="block"><h1 tabindex="-1">My hikes</h1><p>Couldn’t load this page. Check your connection.</p></div>
          {/await}
        {:else if page === 'privacy'}
          <PrivacyPage {externalContent} {setExternalContent} {preferenceMessage} {clearingGuides} {forgetGuides}
            {message} />
        {:else if page === 'about'}
          <AboutPage {meta} />
        {/if}
        <footer>
            {#if meta}<button onclick={() => (page === 'about' ? goBack() : push('about'))}>
              <Info size={15} /> About the data
            </button>{/if}
            <button onclick={() => (page === 'hikes' ? goBack() : push('hikes'))}>My hikes</button>
            <button onclick={() => (page === 'privacy' ? goBack() : push('privacy'))}>Privacy</button>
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
        covered={showWelcome || onTrail || (mobile && (snap === 2 || suggesting))}
        selected={trail}
        {hikeView}
        reports={reportsOnMap ? sections : []}
        {focusedReport}
        matching={page === 'species' && !trail ? rank?.matching : undefined}
        {sheet}
        onSelect={async (id) => openTrail(meta && !offline ? await parentTrail(meta, id) : id)}
        {picks}
        {month}
        {previewed}
        onPreview={previewHike}
        previews={!mobile ? 'card' : listing ? 'sheet' : 'none'}
        inset={mapInset}
        searchable={!offline && ((page === 'home' && !picks) || page === 'browse' || page === 'area' || (page === 'species' && !trail))}
        onSearchArea={searchArea}
        onView={(b) => {
          if (b.some((v, i) => v !== view[i])) view = b
        }}
        toggle={() => (mode = !dark)}
      />
    {/key}
  {/if}
  {#if OnTrailMode}
    <OnTrailMode open={onTrail} bind:active={hiking} bind:docked {meta} {book} {hikeOption} {dark} {offline}
      {externalContent} {thumbnailMode} {reading} enter={enterOnTrail} leave={() => history.back()} spot={spotOnTrail}
      onSaved={() => void refreshSaved().catch(() => {})} {findGuide} />
  {/if}
  {#if showWelcome}<Welcome onFinish={finishWelcome} />{/if}
</div>
