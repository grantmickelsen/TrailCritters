<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right'
  import SpeciesArt from './SpeciesArt.svelte'
  import { dateLabel } from './model'
  import type { Ranked } from './species-list'
  import type { Entry } from './storage'
  import { lastReported, type SamplePhotos, type ScoredReport } from './app-helpers'

  // One species in a ranked report list, with its report count.
  export let row: Ranked<ScoredReport>
  export let nearby: boolean
  export let trailSightings: Map<string, Entry>
  export let samplePhotos: SamplePhotos
  export let thumbnailMode: boolean
  export let openSpecies: (id: string, context: true | 'nearby') => void
</script>

<button class="row animal" data-key={nearby ? 'nearby-' + row.s.id : row.s.id}
  onclick={() => openSpecies(row.s.id, nearby ? 'nearby' : true)}>
  <SpeciesArt species={row.s} {samplePhotos} {thumbnailMode} />
  <span class="grow">
    <strong class:scientific-only={row.scientificOnly}>{row.name}</strong>
    {#if row.recent}<small>{lastReported(row.recent)}</small>{/if}
    {#if !nearby && trailSightings.has(row.s.id)}
      <small class="stamped">✓ You spotted this {dateLabel(trailSightings.get(row.s.id)!.localDate)}</small>
    {/if}
  </span>
  <span class="report-count">{row.count.toLocaleString()}<span class="visually-hidden">{row.count === 1 ? ' report' : ' reports'}</span></span>
  <ChevronRight size={17} />
</button>
