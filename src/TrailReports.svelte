<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import RankHeading from './RankHeading.svelte'
  import ReportRow from './ReportRow.svelte'
  import ShowQuiet from './ShowQuiet.svelte'
  import { dateLabel } from './model'
  import type { Guide, Meta } from './model'
  import { commonName, displayName, type Filter, type Ranked } from './species-list'
  import type { Entry } from './storage'
  import type { SamplePhotos, ScoredReport } from './app-helpers'

  // Species reported on the trail, or along the chosen route followed by the
  // rest of the full named trail, most reported first.
  export let meta: Meta
  export let book: Guide
  export let tab: Filter
  export let shown: Ranked<ScoredReport>[]
  export let shownRest: Ranked<ScoredReport>[]
  export let rankedRest: Ranked<ScoredReport>[]
  export let shownPersonal: Entry[]
  export let hiddenTrail: number
  export let scored: ScoredReport[]
  export let onRoute: boolean
  export let trailSightings: Map<string, Entry>
  export let samplePhotos: SamplePhotos
  export let thumbnailMode: boolean
  export let openSpecies: (id: string, context: true | 'nearby') => void
  export let showAll: () => void
</script>

<section aria-labelledby="trail-reports-heading" class="report-list">
  <h3 id="trail-reports-heading">{onRoute ? 'Reported along this route' : 'Reported on this trail'}</h3>
  {#if shown.length}
    <p class="report-note">Most reported first. A report is one visit, an observer’s day or a checklist,
      that recorded the species on this trail.{onRoute ? ' These species were also reported on this route’s sections.' : ''}</p>
    <RankHeading />
  {/if}
  {#each shown as row (row.s.id)}
    <ReportRow {row} nearby={false} {trailSightings} {samplePhotos} {thumbnailMode} {openSpecies} />
  {:else}
    {#if !shownPersonal.length}
      <p>{meta.baseline ? 'Wildlife data pending for the statewide preview.'
        : !scored.length ? 'No eligible wildlife records yet.'
        : onRoute ? 'No species in this group have section reports on this route.'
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
  {#if !rankedRest.length}<ShowQuiet count={hiddenTrail} {showAll} />{/if}
</section>
{#if rankedRest.length}
  <section aria-labelledby="rest-reports-heading" class="report-list">
    <h3 id="rest-reports-heading">Also reported on the full named trail</h3>
    <p class="report-note">Not reported on this route’s sections. Counts cover the full named trail.</p>
    {#if shownRest.length}<RankHeading />{/if}
    {#each shownRest as row (row.s.id)}
      <ReportRow {row} nearby={false} {trailSightings} {samplePhotos} {thumbnailMode} {openSpecies} />
    {:else}
      <p>No other trail reports in this group.</p>
    {/each}
    <ShowQuiet count={hiddenTrail} {showAll} />
  </section>
{/if}
