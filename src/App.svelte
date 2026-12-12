<script lang="ts">
  import { onMount, tick } from 'svelte'
  import PawPrint from '@lucide/svelte/icons/paw-print'
  import BookOpen from '@lucide/svelte/icons/book-open'
  import Search from '@lucide/svelte/icons/search'
  import X from '@lucide/svelte/icons/x'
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
  import CloudSun from '@lucide/svelte/icons/cloud-sun'
  import WifiOff from '@lucide/svelte/icons/wifi-off'
  import Map from './Map.svelte'
  import Critter from './Critter.svelte'
  import { chooseCritter, type Journey } from './critter'
  import Badge from './Badge.svelte'
  import Identification from './Identification.svelte'
  import {
    art,
    bands,
    center,
    dateLabel,
    fresh,
    grid,
    localDate,
    minimum,
    months,
    score,
    solar,
    state,
    tabFor,
    tabs,
  } from './model'
  import type { Aliases, Box, Guide, Hit, Meta, Posting, Species, Weather } from './model'
  import { bootstrap, guide, root, taxon } from './data'
  import { forecast } from './weather'
  import { download, life, merge, remember, remove, saved, validate } from './storage'
  import type { Entry, Saved } from './storage'

  type Page = 'home' | 'browse' | 'trail' | 'species' | 'life' | 'about'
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
    tab: number
    scroll: number
    origin?: HTMLElement
    height: number
    view: Box
    query: string
  }
  let page: Page = 'home',
    historyStack: Screen[] = []
  let meta: Meta,
    aliases: Aliases = { trail: {}, species: {}, retired: {} }
  let book: Guide | undefined,
    animal: Species | undefined,
    tab = 0
  let map: Map, scroll: HTMLElement, input: HTMLInputElement, panel: HTMLElement, file: HTMLInputElement
  let width = window.innerWidth,
    height = window.innerHeight,
    snap = 0
  let view: Box = state,
    now = Date.now(),
    mode: boolean | undefined
  let systemDark = matchMedia('(prefers-color-scheme: dark)').matches
  let offline = !navigator.onLine
  let query = '',
    suggesting = false,
    hits: Hit[] = [],
    busy = false,
    searchError = false
  let loading = false,
    failed = false,
    failedAction: () => void = initialize
  let entries: Entry[] = [],
    recent: Saved[] = [],
    message = '',
    removed: Entry | undefined
  let weather: Weather = {},
    waiting = false,
    rank: Rank | undefined,
    ranking = false,
    rankError = false
  let worker: Worker,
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
  function launch(button: HTMLElement, species?: Pick<Species, 'name' | 'group'>) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const rect = button.getBoundingClientRect()
    journey = {
      x: rect.right - 22,
      y: Math.min(height - 32, rect.top + rect.height / 2),
      kind: chooseCritter(species),
    }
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
    failed = false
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
      failed = true
      failedAction = initialize
    }
  }
  function connectWorker() {
    worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = ({ data }) => {
      pending.get(data.token)?.(data)
      pending.delete(data.token)
    }
    worker.onerror = () => {
      worker.terminate()
      pending.forEach((fn, token) => fn({ token, error: true }))
      pending.clear()
      worker = undefined!
    }
  }
  onMount(() => {
    connectWorker()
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
      theme.removeEventListener('change', switchTheme)
    }
  })
  function ask(data: object, callback: (result: any) => void) {
    if (!worker) connectWorker()
    const token = ++job
    pending.set(token, callback)
    worker.postMessage({ ...data, token, meta: { release: meta.release, manifest: meta.manifest, searchLookup: meta.searchLookup }, view, now, weather })
    return token
  }
  $: mobile = width < 768
  $: sheet = mobile ? (snap === 0 ? 54 : snap === 1 ? Math.round(height * 0.48) : height - 87) : 0
  $: trail = book?.trail
  $: clock = solar(now, trail?.anchor ?? center(view))
  $: dark = mode ?? (systemDark || clock.dark)
  async function refreshWeather(opened: Guide, time: number) {
    const { anchor } = opened.trail
    if (document.hidden || fresh(weather, anchor, time)) return
    waiting = true
    const result = await forecast(anchor)
    if (book === opened) {
      waiting = false
      if (result) weather = { ...weather, [grid(anchor)]: result }
    }
  }
  $: if (book && !offline) refreshWeather(book, now)
  $: reading = trail && !offline ? fresh(weather, trail.anchor, now) : undefined
  $: scored = book
    ? book.trail.rows
        .map((r) => ({
          ...r,
          s: book!.taxa[r.species_id],
          value: score(r.base, book!.taxa[r.species_id], book!.trail, now, reading),
        }))
        .sort((a, b) => b.value - a.value || b.k - a.k || a.s.name.localeCompare(b.s.name))
    : []
  $: shown = scored.filter((r) => tabFor(r.s.group) === tab && r.value >= minimum)
  $: rare = scored
    .filter((r) => r.recent && !shown.includes(r))
    .sort((a, b) => b.recent!.localeCompare(a.recent!) || a.s.id.localeCompare(b.s.id))
  $: previous = historyStack.at(-1)
  $: fromSearch =
    page === 'trail' && previous?.page === 'species' && !previous.book
      ? scored.find((r) => r.species_id === previous?.animal?.id)
      : undefined
  $: pair = scored.find((r) => r.species_id === animal?.id)
  $: sightings = entries.filter((e) => e.speciesId === animal?.id && e.trailId === trail?.id)
  $: stamps = new Set(entries.map((e) => e.speciesId))
  $: if (started && suggesting && query.trim() && view && !offline) find(query)
  $: if (started && page === 'species' && animal && !trail && view && now && weather && !offline)
    rankTrails(animal)
  $: if (offline && page === 'home' && mobile) snap = 1
  $: if (meta) document.documentElement.style.colorScheme = dark ? 'dark' : 'light'
  function find(q: string) {
    busy = true
    searchError = false
    lookupToken = ask({ query: q }, (data) => {
      if (data.token !== lookupToken || !suggesting || q !== query) return
      busy = false
      if (data.error) searchError = true
      else hits = data.result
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
        if (!rank?.occupied) input.focus({ preventScroll: true })
        else if (returnRow) {
          const origin = returnRow
          returnRow = undefined
          tick().then(() => {
            scroll.scrollTop = origin.scroll
            panel
              .querySelector<HTMLElement>('.ranked[data-key="' + CSS.escape(origin.id) + '"]')
              ?.focus({ preventScroll: true })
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
    suggesting = false
    query = ''
    hits = []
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
        tab,
        scroll: scroll.scrollTop,
        origin: document.activeElement as HTMLElement,
        height: snap,
        view,
        query,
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
    if (next !== 'species') book = undefined
    snap = next === 'home' ? 0 : next === 'browse' || next === 'trail' ? 1 : 2
    scroll.scrollTop = 0
    input.blur()
    heading()
  }
  async function heading() {
    await tick()
    panel.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
  }
  function back() {
    journey = undefined
    if (suggesting) {
      clearSearch()
      input.focus({ preventScroll: true })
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
    animal = old.animal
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
    animal = undefined
    rank = undefined
    clearSearch()
    snap = 0
    loading = false
    failed = false
    message = ''
    scroll.scrollTop = 0
    tick().then(() => map?.fit())
  }
  function fitTrail() {
    if (trail && (!mobile || snap < 2)) map?.fit(trail.bounds)
  }
  function setSnap(value: number) {
    snap = value
    tick().then(() => {
      if (trail) fitTrail()
    })
  }
  function key(event: KeyboardEvent) {
    if (event.key === 'Escape') {
      back()
      return
    }
    if (!suggesting) return
    const buttons = Array.from(panel.querySelectorAll<HTMLElement>('.results button'))
    const index = buttons.indexOf(document.activeElement as HTMLElement)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = event.key === 'ArrowDown' ? index + 1 : index - 1
      if (next < 0 || next >= buttons.length) input.focus()
      else buttons[next].focus()
    }
    if (event.key === 'Enter' && document.activeElement === input && !busy) buttons[0]?.click()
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
  async function openTrail(id: string, retry = false) {
    if (!retry) push('trail')
    const token = ++navigation
    loading = true
    failed = false
    waiting = false
    const cached = recent.find((r) => r.id === id)
    try {
      let opened: Guide
      if (cached && (offline || cached.trail.version === meta.release)) opened = cached
      else if (offline) throw Error()
      else
        opened = await current((m) => guide(m, aliases.trail[id] ?? id)).catch((error) => {
          if (cached) return cached
          throw error
        })
      if (token !== navigation) return
      book = opened
      loading = false
      const available = opened.trail.rows
      const first = tabs.findIndex((_, i) =>
        available.some((r) => {
          const s = opened.taxa[r.species_id]
          return (
            tabFor(s.group) === i &&
            score(
              r.base,
              s,
              opened.trail,
              Date.now(),
              offline ? undefined : fresh(weather, opened.trail.anchor, Date.now()),
            ) >= minimum
          )
        }),
      )
      tab =
        first < 0
          ? Math.max(
              0,
              tabs.findIndex((_, i) =>
                available.some((r) => tabFor(opened.taxa[r.species_id].group) === i),
              ),
            )
          : first
      heading()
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
        failedAction = () => openTrail(id, true)
      }
    }
  }
  async function openSpecies(id: string, context = false, retry = false) {
    if (!retry) push('species')
    if (!context) {
      book = undefined
      snap = 1
    }
    const token = ++navigation
    loading = true
    failed = false
    try {
      const item = book?.taxa[id] ?? (await current((m) => taxon(m, aliases.species[id] ?? id)))
      if (token !== navigation) return
      animal = item
      loading = false
      heading()
    } catch {
      if (token === navigation) {
        loading = false
        failed = true
        failedAction = () => openSpecies(id, context, true)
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
    } catch {
      message = 'Could not save this change. Check your device storage.'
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
      message = added + ' added · ' + (rows.length - added) + ' duplicates'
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
    suggesting = !!query.trim()
    busy = suggesting
  }
  $: if (restoreFocus && !busy && hits.length) {
    restoreFocus = false
    tick().then(() =>
      panel
        .querySelector<HTMLElement>('.results button[data-key="' + CSS.escape(focusKey) + '"]')
        ?.focus({ preventScroll: true }),
    )
  }
  $: listGroups = [...new Set(entries.map((e) => e.trailId))]
    .map((id) => entries.filter((e) => e.trailId === id))
    .sort((a, b) => a[0].trailName.localeCompare(b[0].trailName))
</script>

<svelte:window
  bind:innerWidth={width}
  bind:innerHeight={height}
  on:keydown={key}
  on:offline={() => (offline = true)}
  on:online={() => {
    offline = false
    if (!meta) initialize()
  }}
  on:focus={updateTime}
/>
<svelte:document on:visibilitychange={updateTime} />
<div class="app" class:dark class:arriving={!!journey}>
  {#if journey && !failed && !rankError}
    {#key journey}
      <Critter
        {journey}
        destination={() => map?.landing(rank?.rows)}
        done={() => (journey = undefined)}
      />
    {/key}
  {/if}
  {#if meta}
    {#key meta.release}
      <Map
        bind:this={map}
        {meta}
        {now}
        {reading}
        {dark}
        {offline}
        selected={trail}
        matching={page === 'species' && !trail ? rank?.matching : undefined}
        {sheet}
        onSelect={openTrail}
        onView={(b) => {
          if (b.some((v, i) => v !== view[i])) view = b
        }}
        toggle={() => (mode = !dark)}
      />
    {/key}
  {/if}
  <aside bind:this={panel} aria-label="Field guide" style:--height={sheet + 'px'}>
    <header>
      <button class="brand" onclick={home}>
        <PawPrint size={29} fill="currentColor" strokeWidth={1.5} />Trailcritters
      </button>
      <button class="life" onclick={() => (page === 'life' ? back() : push('life'))}>
        <BookOpen size={19} /> Life list{entries.length ? ' · ' + entries.length : ''}
      </button>
    </header>
    <div class="search">
      <div class="field">
        <Search size={21} /><input
          bind:this={input}
          placeholder="Search trails or species"
          aria-label="Search trails or species"
          bind:value={query}
          oninput={handleInput}
          onfocus={() => (suggesting = !!query.trim())}
          autocomplete="off"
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
        <div class="results" aria-live="polite">
          {#if offline}
            <p>Offline · Search saved trails</p>
            {#each recent.filter((g) => g.trail.name
                .toLowerCase()
                .includes(query.trim().toLowerCase())) as g}
              <button
                onclick={(event) => {
                  openTrail(g.id)
                  launch(event.currentTarget)
                }}
              >
                {g.trail.name}
              </button>
            {:else}<p>Open this trail online to save it here.</p>{/each}
          {:else if searchError || (failed && !meta)}<p>Couldn’t load search.</p>
            <button onclick={() => (meta ? find(query) : initialize())}>Retry</button>
          {:else if busy || !started}<p>Loading search…</p>
          {:else if !hits.length}<p>No matches</p>
          {:else}
            {#each ['trail', 'species'] as kind}
              {@const items = hits.filter((h) => h.kind === kind)}
              {#if items.length}<h3>{kind === 'trail' ? 'Trails' : 'Species'}</h3>{/if}
              {#each items as hit}
                <button
                  data-key={hit.id}
                  onclick={(event) => {
                    if (kind === 'trail') openTrail(hit.id)
                    else openSpecies(hit.id)
                    launch(event.currentTarget, kind === 'species' ? hit : undefined)
                  }}
                >
                  {#if kind === 'trail'}<Mountain size={19} />{:else}<Leaf size={19} />{/if}
                  <span>
                    <strong>{hit.name}</strong><small>{hit.area || hit.group}</small>
                  </span><ChevronRight size={17} />
                </button>
              {/each}
            {/each}
          {/if}
        </div>
      {/if}
    </div>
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
        <button class:active={snap === 0} aria-label="Collapse sheet" onclick={() => setSnap(0)}>
          <ChevronDown />
        </button>
        <button class:active={snap === 1} aria-label="Half height" onclick={() => setSnap(1)}>
          <Minus />
        </button>
        <button class:active={snap === 2} aria-label="Full height" onclick={() => setSnap(2)}>
          <ChevronUp />
        </button>
        <button class="mobile-brand" onclick={home}>
          <PawPrint size={18} fill="currentColor" />Trailcritters
        </button>
        <button class="mobile-life" onclick={() => (page === 'life' ? back() : push('life'))}>
          <BookOpen size={18} /> Life list
        </button>
      </div>
      <main bind:this={scroll} inert={mobile && snap === 0}>
        {#if page !== 'home'}<nav>
            <button onclick={back}><ArrowLeft size={18} /> Back</button>
            <button onclick={home} aria-label="Close field guide"><X size={19} /></button>
          </nav>{/if}
        {#if meta?.sample && (page === 'trail' || page === 'species')}
          <div class="notice sample">Sample guide · Simulated sightings</div>
        {/if}
        {#if offline}<div class="notice">
            <WifiOff size={16} /> Offline {book ? ' · ' + dateLabel(book.cutoff) : ''}
          </div>{/if}
        {#if failed}
          <div class="block">
            <h1 tabindex="-1">
              {offline ? 'Open this trail online to save it here.' : 'Couldn’t load the field guide.'}
            </h1>
            <button class="primary" onclick={failedAction}>Retry</button>
          </div>
        {:else if loading || (!meta && page !== 'life')}<div class="block" role="status">
            Loading field guide…
          </div>
        {:else if page === 'home' || page === 'browse'}
          {#if meta.baseline}<div class="notice">Statewide trail preview · Wildlife pending</div>{/if}
          {#if page === 'home'}<div class="hero">
              <img
                src="/art/valley.webp"
                alt="A fox among California poppies overlooking Yosemite Valley"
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
                  <strong>{t.name}</strong><small>{t.area || 'Unavailable'}</small>
                </span><ChevronRight size={17} />
              </button>
            {:else}<p>Open a trail online to save its field guide here.</p>{/each}
            {#if page === 'home' && meta.baseline}<a class="catalog-link" href="/">
                Explore sample sightings <ArrowRight size={16} />
              </a>{/if}
            {#if page === 'home' && !offline && meta.sample}
              <h2>Meet the locals</h2>
              <div class="locals">
                {#each [[0, 'Mule Deer'], [1, 'California Quail'], [4, 'California Poppy']] as item}
                  <button
                    data-key={'s-' + item[0]}
                    onclick={(event) => {
                      openSpecies('s-' + item[0])
                      launch(event.currentTarget, { name: String(item[1]), group: '' })
                    }}
                  >
                    <span
                      class="art"
                      style:--x={Number(item[0]) % 3}
                      style:--y={Math.floor(Number(item[0]) / 3)}
                    ></span>{item[1]}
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
            <img src="/art/valley.webp" alt="Illustrated California wilderness" />
          </div>
          <div class="block">
            <h1 tabindex="-1">{trail.name}</h1>
            <div class="area"><MapPin size={16} />{trail.area || 'Unavailable'}</div>
            {#if trail.rich}<strong class="badge"><Leaf size={16} /> Lots of life</strong>{/if}
            <div class="facts">
              <div>Length<strong>{(trail.length_m / 1609.344).toFixed(1)} mi</strong></div>
              <div>
                Ascent<strong>
                  {trail.gain_m === null ? 'Unavailable' : Math.round(trail.gain_m / 0.3048) + ' ft'}
                </strong>
              </div>
              <div>Difficulty<strong>{trail.difficulty ?? 'Unavailable'}</strong></div>
            </div>
            <div class="context"><Sun size={16} /> {months[clock.month]} · {bands[clock.band]}</div>
            <div class="context">
              <CloudSun size={16} />
              {reading
                ? Math.round(reading.T) + ' °C · ' + Math.round(reading.W) + ' km/h wind' +
                  (reading.direction == null || !reading.W ? '' : ' from ' +
                    ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(reading.direction / 45) % 8])
                : waiting
                  ? 'Checking weather…'
                  : 'Weather unavailable'}
            </div>
            <div class="context"><Leaf size={16} /> {trail.habitats.join(', ') || 'Unavailable'}</div>
            {#if fromSearch}
              <button
                class="row"
                data-key={'picked-' + fromSearch.s.id}
                onclick={() => openSpecies(fromSearch!.s.id, true)}
              >
                <span
                  class="art"
                  style:--x={art(fromSearch.s) % 3}
                  style:--y={Math.floor(art(fromSearch.s) / 3)}
                ></span>
                <span class="grow">
                  <strong>{fromSearch.s.name}</strong><Badge value={fromSearch.value} />
                  {#if stamps.has(fromSearch.s.id)}<small class="stamped">
                      ✓ Spotted {entries.find(
                        (e) => e.trailId === trail?.id && e.speciesId === fromSearch?.s.id,
                      )?.localDate ?? ''}
                    </small>{/if}
                </span><ChevronRight size={17} />
              </button>
              <button class="primary wide" onclick={() => spot(fromSearch!.s)}>
                <PawPrint size={19} />Spotted it!
              </button>
              <div role="status">{message}</div>
            {/if}
            <h2>Field guide</h2>
            <div class="tabs">
              {#each tabs as title, i}<button
                  class:active={tab === i}
                  aria-pressed={tab === i}
                  disabled={!scored.some((r) => tabFor(r.s.group) === i)}
                  onclick={() => (tab = i)}
                >
                  {title}
                </button>{/each}
            </div>
            {#each shown as row (row.s.id)}
              <button
                class="row animal"
                data-key={row.s.id}
                onclick={() => openSpecies(row.s.id, true)}
              >
                <span class="art" style:--x={art(row.s) % 3} style:--y={Math.floor(art(row.s) / 3)}
                ></span>
                <span class="grow">
                  <strong>{row.s.name}</strong><Badge value={row.value} />{#if row.few}<small>
                      Few records
                    </small>{/if}
                  {#if stamps.has(row.s.id)}<small class="stamped">
                      ✓ Spotted {entries.find(
                        (e) => e.speciesId === row.s.id && e.trailId === trail?.id,
                      )?.localDate ?? ''}
                    </small>{/if}
                </span><ChevronRight size={17} />
              </button>
            {:else}<p>
                {meta.baseline
                  ? 'Wildlife data pending for the statewide preview.'
                  : scored.length
                    ? 'Only rarely recorded here.'
                    : 'No eligible wildlife records yet.'}
              </p>{/each}
            {#if rare.length}
              <h3>Recent rare sightings</h3>
              {#each rare as r}
                <button class="row" data-key={r.s.id} onclick={() => openSpecies(r.s.id, true)}>
                  <strong class="grow">{r.s.name}</strong>{months[+r.recent!.slice(5) - 1]}
                  {r.recent!.slice(0, 4)}
                </button>
              {/each}
              <small>Updated {dateLabel(book.cutoff)}</small>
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
          <div class="block detail">
            {#if trail}<small>{trail.name}</small>{/if}
            <div class="profile">
              {#if animal.media && !brokenPhoto}
                <figure>
                  <img src={animal.media.url} alt={animal.name} onerror={() => (brokenPhoto = true)} />
                  <figcaption>
                    <a href={animal.media.source}>{animal.media.creator}</a> ·
                    <a href={animal.media.licenseUrl}>{animal.media.license}</a>
                    {animal.media.modification}
                  </figcaption>
                </figure>
              {:else}<span
                  class="art"
                  style:--x={art(animal) % 3}
                  style:--y={Math.floor(art(animal) / 3)}
                ></span>{/if}
              <div>
                <h1 tabindex="-1">{animal.name}</h1>
                {#if pair}<Badge value={pair.value} />{#if pair.few}<small>
                      Few records
                    </small>{/if}{:else}<i>{animal.scientific}</i>{/if}
                {#if stamps.has(animal.id)}<div class="stamped">
                    ✓ Spotted {sightings[0]?.localDate ?? ''}
                  </div>{/if}
              </div>
            </div>
            {#if trail}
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
              {#if rankError}<p>Couldn’t load these trails.</p>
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
                    onclick={(event) => {
                      const species = animal
                      openTrail(row.id)
                      launch(event.currentTarget, species)
                    }}
                  >
                    <span class="grow">
                      <strong>{row.name}</strong><small>{row.area}</small><Badge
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
                ? stamps.size + ' species · ' + entries.length + ' sightings'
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
            <div role="status">
              {message}{#if removed}<button class="text-action" onclick={() => changeList(removed!)}>
                  Undo
                </button>{/if}
            </div>
            {#each listGroups as list}
              <h2>{list[0].trailName}</h2>
              {#each list as e}
                <div class="row">
                  <span class="grow">
                    <strong>{e.speciesName}</strong><small>{dateLabel(e.localDate)}</small>
                  </span>
                  <button class="text-action" onclick={() => changeList(e, true)}>Remove</button>
                </div>
              {/each}
            {/each}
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
              Badges describe how often visitors recorded a species on comparable visits. Season, local
              solar time and available weather affect the order. Selective reporting and camera use can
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
            <h3>Map and conditions</h3>
            <p>
              Where available, <a href="https://landfire.gov/vegetation">LANDFIRE 2025</a> guides
              plant type, cover and height. NASA EOSDIS <a href="https://www.earthdata.nasa.gov/gibs">GIBS</a>
              provides NOAA-20 VIIRS eight-day greenness and daily snow imagery. Clouds and gaps can
              limit coverage. Seasonal colors and modeled weather fill gaps. Individual plants, rock,
              wind and snow patches are illustrations. Check local trail reports before heading out.
            </p>
            <p>
              Map © OpenStreetMap contributors, OpenMapTiles and OpenFreeMap. Overview relief from <a
                href="https://registry.opendata.aws/terrain-tiles/"
              >
                Terrain Tiles
              </a>. Weather by <a href="https://open-meteo.com/">Open-Meteo</a> · CC BY 4.0.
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
        {#if meta}<footer>
            <button onclick={() => (page === 'about' ? back() : push('about'))}>
              <Info size={15} /> About the data
            </button>
            <small>
              {meta.sample ? 'Sample · ' : meta.baseline ? 'Trail preview · ' : ''}{dateLabel(
                book?.cutoff || meta.cutoff,
              )}{now - Date.parse(meta.cutoff) > 45 * 86400000 ? ' · Over 45 days old' : ''}
            </small>
          </footer>{/if}
      </main>
    </div>
  </aside>
</div>
