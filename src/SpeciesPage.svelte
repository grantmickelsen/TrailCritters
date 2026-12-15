<script lang="ts">
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import ChevronUp from '@lucide/svelte/icons/chevron-up'
  import PawPrint from '@lucide/svelte/icons/paw-print'
  import Star from '@lucide/svelte/icons/star'
  import Badge from './Badge.svelte'
  import HikeOptions from './HikeOptions.svelte'
  import Identification from './Identification.svelte'
  import ReportSections from './ReportSections.svelte'
  import SpeciesArt from './SpeciesArt.svelte'
  import TrailRanking from './TrailRanking.svelte'
  import { dateLabel, minimum } from './model'
  import type { Hike, HikeOption, Meta, ReportSection, Species, Trail } from './model'
  import { commonName, displayName, scientificName } from './species-list'
  import type { Entry } from './storage'
  import { localMedia, type Rank, type SamplePhotos, type ScoredReport } from './app-helpers'

  // A species profile. Opened from a trail, it shows that trail's reports
  // and logs sightings. Opened from search, it ranks trails in view.
  export let meta: Meta
  export let animal: Species
  export let trail: Trail | undefined
  export let hike: Hike | undefined
  export let hikeOption: HikeOption | undefined
  export let chooseHike: (id: string) => void
  export let nearbyDetail: boolean
  export let pair: ScoredReport | undefined
  export let sections: ReportSection[]
  export let reportsOnMap: boolean
  export let focusedReport: number | undefined
  export let focusReport: (index: number) => void
  export let revealSections: () => void
  export let reportHeading: HTMLHeadingElement | undefined = undefined
  export let externalContent: boolean
  export let brokenPhoto: boolean
  export let expanded: boolean
  export let trailSightings: Map<string, Entry>
  export let inLifeList: boolean
  export let message: string
  export let spot: (species: Species) => void
  export let samplePhotos: SamplePhotos
  export let thumbnailMode: boolean
  export let offline: boolean
  export let rank: Rank | undefined
  export let ranking: boolean
  export let rankError: boolean
  export let rankTrails: (species: Species) => void
  export let nearest: () => void
  export let openTrail: (button: HTMLElement, id: string) => void
  $: photo = samplePhotos?.[animal.id] ?? localMedia(animal)
</script>

<div class="block detail">
  {#if trail}<small>{nearbyDetail ? 'Reported near ' : ''}{trail.name}</small>{/if}
  {#if hike && !nearbyDetail}<HikeOptions {hike} option={hikeOption} select={chooseHike} details={false} />{/if}
  {#if reportsOnMap}
    <h1 class="report-map-heading" tabindex="-1" bind:this={reportHeading}>{displayName(animal)}</h1>
    <ReportSections {trail} {animal} {sections} onMap={true} {focusedReport} {focusReport} {revealSections} />
  {/if}
  <div class="profile">
    {#if photo}
      <figure>
        <SpeciesArt species={animal} {samplePhotos} {thumbnailMode} />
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
    {:else}<SpeciesArt species={animal} {samplePhotos} {thumbnailMode} />{/if}
    <div>
      {#if !reportsOnMap}<h1 tabindex="-1" class:scientific-only={!commonName(animal)}>{displayName(animal)}</h1>{/if}
      {#if commonName(animal)}<p class="scientific"><i>{scientificName(animal)}</i></p>{/if}
      {#if nearbyDetail && pair}
        <span class="report-name">
          <small>{pair.k.toLocaleString()} nearby {pair.k === 1 ? 'report' : 'reports'}</small>
          {#if pair.value >= minimum}<span class="report-star" title="Meets the guide’s reporting threshold">
              <Star size={14} fill="currentColor" aria-hidden="true" />
              <span class="visually-hidden">Meets the guide’s reporting threshold</span>
            </span>{/if}
        </span>
      {:else if pair}<Badge value={pair.value} />{#if pair.few}<small>
            Few records
          </small>{/if}{/if}
      {#if trailSightings.has(animal.id)}<div class="stamped">
          ✓ You spotted this {dateLabel(trailSightings.get(animal.id)!.localDate)}
        </div>{:else if inLifeList}<div class="stamped">
          ✓ In your life list
        </div>{/if}
    </div>
  </div>
  {#if trail}
    {#if sections.length && !reportsOnMap}
      <ReportSections {trail} {animal} {sections} onMap={false} {focusedReport} {focusReport} {revealSections} />
    {/if}
    {#if hikeOption && !nearbyDetail && !sections.length}<p>No qualifying section reports on this hike.</p>{/if}
    <button class="primary wide" onclick={() => spot(animal)}>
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
    <TrailRanking {meta} {animal} {photo} {offline} {rank} {ranking} {rankError} retry={() => rankTrails(animal)}
      {nearest} {openTrail} />
  {/if}
</div>
