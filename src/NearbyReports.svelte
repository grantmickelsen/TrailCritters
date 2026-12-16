<script lang="ts">
  import RankHeading from './RankHeading.svelte'
  import ReportRow from './ReportRow.svelte'
  import ShowQuiet from './ShowQuiet.svelte'
  import type { Filter, Ranked } from './species-list'
  import type { Entry } from './storage'
  import type { SamplePhotos, ScoredReport } from './app-helpers'

  // Off-trail reports from about six miles around the trail midpoint.
  export let failed: boolean
  export let deferred: boolean
  export let loading: boolean
  export let offline: boolean
  export let tab: Filter
  export let shown: Ranked<ScoredReport>[]
  export let total: number
  export let hidden: number
  export let trailSightings: Map<string, Entry>
  export let samplePhotos: SamplePhotos
  export let thumbnailMode: boolean
  export let openSpecies: (id: string, context: true | 'nearby') => void
  export let retry: () => void
  export let showAll: () => void
</script>

<section aria-labelledby="nearby-reports-heading" class="report-list">
  <h3 id="nearby-reports-heading">Reported nearby</h3>
  {#if loading}
    <p role="status">Loading nearby reports…</p>
  {:else if failed}
    <p>Nearby reports are unavailable.</p>
    {#if !offline}<button class="text-action" onclick={retry}>Retry nearby reports</button>{/if}
  {:else if deferred}
    {#if offline}<p>Go online to load nearby reports.</p>
    {:else}<button class="text-action" onclick={retry}>Show nearby reports</button>{/if}
  {:else}
    <p class="report-note">Off-trail reports from an area about 6 miles across around the trail midpoint, most reported first.</p>
    {#if shown.length}<RankHeading />{/if}
    {#each shown as row (row.s.id)}
      <ReportRow {row} nearby={true} {trailSightings} {samplePhotos} {thumbnailMode} {openSpecies} />
    {:else}
      <p>{!total ? 'No nearby reports yet.'
        : tab === 'animals' ? 'No nearby animal reports yet.' : 'No nearby reports in this group yet.'}</p>
    {/each}
    <ShowQuiet count={hidden} {showAll} />
  {/if}
</section>
