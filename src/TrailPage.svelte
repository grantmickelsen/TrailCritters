<script lang="ts">
  import Footprints from '@lucide/svelte/icons/footprints'
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import CarFront from '@lucide/svelte/icons/car-front'
  import PawPrint from '@lucide/svelte/icons/paw-print'
  import NearbyReports from './NearbyReports.svelte'
  import SpeciesArt from './SpeciesArt.svelte'
  import TrailHeader from './TrailHeader.svelte'
  import TrailReports from './TrailReports.svelte'
  import { dateLabel, solar } from './model'
  import type { Guide, Hike, HikeOption, Meta, Reading, Species } from './model'
  import { filters, inFilter, leads, rankReports, reportCounts, type Filter } from './species-list'
  import type { Entry } from './storage'
  import { routeReports, scoreReports } from './app-helpers'

  // A trail's field guide: the trail and its trailhead, then the wildlife
  // reported on it and nearby.
  export let meta: Meta
  export let book: Guide
  export let hike: Hike | undefined
  export let hikeOption: HikeOption | undefined
  export let segmentKeys: string[]
  export let chooseHike: (id: string) => void
  export let externalContent: boolean
  export let offline: boolean
  export let now: number
  export let clock: ReturnType<typeof solar>
  export let reading: Reading | undefined
  export let waiting: boolean
  export let tab: Filter
  export let setTab: (tab: Filter) => void
  export let trailSightings: Map<string, Entry>
  /** The species chosen in search before this trail, if any. */
  export let pickedSpeciesId: string | undefined
  export let message: string
  export let thumbnailMode: boolean
  export let openSpecies: (id: string, context: true | 'nearby') => void
  export let retryNearby: () => void
  export let nearbyLoading: boolean
  export let spot: (species: Species) => void
  /** Opens On Trail mode: the plan for this trail, or the hike in progress. */
  export let startHike: () => void
  export let hiking: boolean
  /** A trail was saved for offline. */
  export let onSaved: () => void

  let driving = false

  $: trail = book.trail
  $: scored = scoreReports(book, trail.rows, now, reading)
  $: nearbyScored = scoreReports(book, book.nearby ?? [], now, reading)
  // With a route chosen, the list counts that route's sections. Species
  // without section reports follow under the full named trail.
  $: routeSections = routeReports(hikeOption ? hike : undefined, segmentKeys)
  $: trailCounts = reportCounts(trail.rows, routeSections)
  $: rankedTrail = rankReports(scored, trailCounts)
  $: rankedRest = routeSections
    ? rankReports(scored.filter((row) => !trailCounts.get(row.species_id)), reportCounts(trail.rows))
    : []
  $: rankedNearby = rankReports(nearbyScored, reportCounts(book.nearby ?? []))
  $: reportedSpecies = new Set(scored.map((row) => row.species_id))
  $: personalReports = [...trailSightings.values()].filter((entry) => !reportedSpecies.has(entry.speciesId))
  $: available = new Set(filters.filter((f) => f.id === 'animals' || f.id === 'all' ||
    [...scored, ...nearbyScored].some((row) => f.match(row.s.group)) ||
    personalReports.some((entry) => book.taxa[entry.speciesId] && f.match(book.taxa[entry.speciesId].group)))
    .map((f) => f.id))
  $: shown = rankedTrail.filter((row) => inFilter(tab, row.s.group))
  $: shownRest = rankedRest.filter((row) => inFilter(tab, row.s.group))
  $: shownNearby = rankedNearby.filter((row) => inFilter(tab, row.s.group))
  $: hiddenTrail = tab === 'animals' ? [...rankedTrail, ...rankedRest].filter((row) => !leads(row.s.group)).length : 0
  $: hiddenNearby = tab === 'animals' ? rankedNearby.filter((row) => !leads(row.s.group)).length : 0
  $: shownPersonal = personalReports.filter((entry) => {
    const species = book.taxa[entry.speciesId]
    return !species || inFilter(tab, species.group)
  })
  $: fromSearch = pickedSpeciesId === undefined
    ? undefined
    : [...rankedTrail, ...rankedRest].find((r) => r.species_id === pickedSpeciesId)
  const showAll = () => setTab('all')
</script>

<div class="hero small">
  <img src="/art/valley.webp" alt="" width="960" height="427" decoding="async" />
</div>
<div class="block">
  <TrailHeader {meta} {trail} facilities={book.facilities} {hike} {hikeOption} {chooseHike} {externalContent} {clock} {reading} {waiting}>
    <div class="go">
      {#if !hiking}
        <button aria-expanded={driving} onclick={() => (driving = !driving)}><CarFront size={19} />Drive there</button>
      {/if}
      <button class="primary" onclick={startHike}>
        <Footprints size={19} />{hiking ? 'Return to hike' : 'Start hike'}
      </button>
    </div>
    {#if driving && !hiking}
      {#await import('./on-trail/DriveThere.svelte') then { default: DriveThere }}
        {#key trail.id}<DriveThere {meta} {book} {hikeOption} {externalContent} {offline} {onSaved} />{/key}
      {:catch}<p role="status">Couldn’t load directions. Check your connection.</p>{/await}
    {/if}
  </TrailHeader>
  {#if fromSearch}
    <button
      class="row"
      data-key={'picked-' + fromSearch.s.id}
      onclick={() => openSpecies(fromSearch!.s.id, true)}
    >
      <SpeciesArt species={fromSearch.s} {thumbnailMode} />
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
        onclick={() => setTab(filter.id)}
      >
        {filter.label}
      </button>{/each}
  </div>
  <TrailReports {meta} {book} {tab} {shown} {shownRest} {rankedRest} {shownPersonal} {hiddenTrail} {scored}
    onRoute={!!routeSections} {trailSightings} {thumbnailMode} {openSpecies} {showAll} />
  {#if book.nearby || book.nearbyFailed || book.nearbyPath}
    <NearbyReports failed={!!book.nearbyFailed} {offline} {tab} shown={shownNearby} total={nearbyScored.length}
      hidden={hiddenNearby} deferred={!!book.nearbyPath} loading={nearbyLoading}
      {trailSightings} {thumbnailMode} {openSpecies} retry={retryNearby} {showAll} />
  {/if}
  {#if book.credits.length}<details>
      <summary>Observation credits</summary>{#each book.credits as credit}
        <a href={credit.url} target="_blank" rel="noreferrer">
          {credit.creator} · {credit.license}
        </a>
      {/each}
    </details>{/if}
</div>
