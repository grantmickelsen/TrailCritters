<script lang="ts">
  import CalendarDays from '@lucide/svelte/icons/calendar-days'
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import { animalGroups, type AnimalGroup } from './discover'
  import { months } from './model'

  // Month and animal group for the home map and its list. Phones get one
  // sideways-scrolling row over the map, with the system's own month picker.
  export let month: number
  export let group: AnimalGroup
  export let compact: boolean
</script>

<div class="discover-filters" class:compact role="group" aria-label="Filter the map">
  {#if compact}
    <label class="chip month-chip">
      <CalendarDays size={16} />
      <select aria-label="Month" bind:value={month}>
        {#each months as name, i}<option value={i}>{name}</option>{/each}
      </select>
      <ChevronDown size={15} />
    </label>
  {:else}
    <div class="months" role="group" aria-label="Month">
      {#each months as name, i}
        <button aria-label={name} title={name} aria-pressed={month === i} onclick={() => (month = i)}>{name[0]}</button>
      {/each}
    </div>
  {/if}
  <div class="groups" role="group" aria-label="Wildlife">
    {#each animalGroups as { id, label, short }}
      <button class="chip" aria-pressed={group === id} aria-label={label} onclick={() => (group = id)}>{compact ? short : label}</button>
    {/each}
  </div>
</div>

<style>
  .discover-filters {
    padding: 0 20px 14px;
    border-bottom: 1px solid var(--edge);
  }
  .months {
    display: grid;
    grid-template-columns: repeat(12, 1fr);
    gap: 2px;
  }
  .months button {
    min-height: 34px;
    border-radius: 7px;
    font-size: 13px;
  }
  .months button:hover:not([aria-pressed='true']) {
    background: var(--hover);
  }
  .months [aria-pressed='true'],
  .chip[aria-pressed='true'] {
    border-color: var(--forest);
    background: var(--forest);
    color: var(--contrast);
  }
  .groups {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
  }
  .chip {
    min-height: 34px;
    padding: 0 12px;
    border: 1px solid var(--edge);
    border-radius: 999px;
    background: var(--card);
    font-size: 13.5px;
    font-weight: 800;
    white-space: nowrap;
  }
  .compact {
    display: flex;
    gap: 7px;
    padding: 9px 14px 8px;
    border: 0;
    overflow-x: auto;
    overscroll-behavior-x: contain;
    scrollbar-width: none;
    pointer-events: auto;
  }
  .compact .groups {
    flex-wrap: nowrap;
    margin: 0;
    gap: 7px;
  }
  .compact .chip {
    min-height: 40px;
    padding: 0 14px;
    border-color: var(--ink);
    box-shadow: 0 2px 7px #2527212e;
    font-size: 14px;
  }
  .month-chip {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    flex-shrink: 0;
  }
  .month-chip select {
    /* The text sits between the icons; the whole chip opens the picker. */
    margin: 0 -21px 0 -22px;
    padding: 9px 21px 9px 22px;
    border: 0;
    appearance: none;
    background: none;
    color: inherit;
    /* 16px keeps iOS from zooming the page in. */
    font: 800 16px 'Nunito Variable', sans-serif;
  }
  .month-chip select option {
    background: var(--card);
    color: var(--ink);
  }
  .month-chip:focus-within {
    outline: 3px solid var(--rust);
  }
  .month-chip select:focus-visible {
    outline: none;
  }
</style>
