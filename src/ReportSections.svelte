<script lang="ts">
  import MapPin from '@lucide/svelte/icons/map-pin'
  import type { ReportSection, Species, Trail } from './model'
  import { reportColor, sectionCountNote, sectionTotals, visitLabel } from './report-sections'

  // A species' reports by trail section, below the whole-trail count. On the
  // map, each section row can focus its stretch.
  export let trail: Trail | undefined
  export let animal: Species | undefined
  export let sections: ReportSection[]
  export let onMap: boolean
  export let focusedReport: number | undefined
  export let focusReport: (index: number) => void
  export let revealSections: () => void
  $: whole = sectionTotals(trail, animal, sections)
</script>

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
