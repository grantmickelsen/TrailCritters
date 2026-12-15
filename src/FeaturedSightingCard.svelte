<script lang="ts">
  import ArrowRight from '@lucide/svelte/icons/arrow-right'
  import WildlifeIcon from './WildlifeIcon.svelte'
  import { monthName, type Choice } from './featured-sighting'
  import { reportColor, visitLabel } from './report-sections'

  // The home page's featured sighting: where on one hike an animal turns up,
  // drawn as the same numbered, colored stretches the trail page uses.
  export let choice: Choice
  export let open: (trailId: string, speciesId: string) => void
  $: s = choice.sighting
  $: eyebrow = choice.why === 'near' ? `Closest to you · ${choice.miles} mi`
    : choice.why === 'season' ? `Often reported in ${monthName(choice.month)}` : 'Today’s sighting'
  $: exceeded = s.sections.some((section) => section.visits > s.wholeVisits)
  let photoFailed = false
  $: if (s) photoFailed = false
</script>

<section class="block sighting-card" aria-labelledby="sighting-title" data-trail={s.trailId} data-species={s.speciesId}>
  <p class="sighting-eyebrow">{eyebrow}</p>
  <div class="sighting-head">
    {#if s.photo && !photoFailed}
      <img class="sighting-art" src={s.photo} alt="" width="64" height="64" decoding="async"
        onerror={() => (photoFailed = true)} />
    {:else if s.art !== undefined}
      <span class="art sighting-art" aria-hidden="true" style:--x={s.art % 3} style:--y={Math.floor(s.art / 3)}></span>
    {:else}
      <span class="sighting-art sighting-icon" aria-hidden="true"><WildlifeIcon group={s.group} size={28} /></span>
    {/if}
    <div class="grow">
      <h2 id="sighting-title">{s.speciesName} <span>on</span> {s.trailName}</h2>
      <small>{visitLabel(s.wholeVisits)} on the whole trail</small>
    </div>
  </div>
  <div class="sighting-body">
    <svg class="sighting-map" viewBox="0 0 {s.map.width} {s.map.height}" role="img"
      aria-label="{s.trailName}, with the {s.sections.length} stretches where {s.speciesName} was reported">
      <path class="sighting-trail" d={s.map.trail} />
      {#each s.map.sections as d, i}<path class="sighting-stretch" d={d} stroke={reportColor(i)} />{/each}
      {#each s.map.marks as [x, y], i}
        <g class="sighting-mark" transform="translate({x} {y})">
          <circle r="6" fill={reportColor(i)} /><text dy="0.35em">{i + 1}</text>
        </g>
      {/each}
    </svg>
    <ul class="sighting-stretches" aria-label="Reports by trail section">
      {#each s.sections as section, i}
        <li>
          <span class="section-number" style:--section-color={reportColor(i)} aria-hidden="true">{i + 1}</span>
          <span class="grow">{section.label}</span><strong>{section.visits.toLocaleString()}</strong>
        </li>
      {/each}
    </ul>
  </div>
  <p class="sighting-note">Reporting visits by stretch{exceeded
    ? '. Stretches count reports within 100 m, so one can exceed the whole trail.' : '.'}</p>
  <button class="featured-reports" aria-label="See where: {s.speciesName} on {s.trailName}"
    onclick={() => open(s.trailId, s.speciesId)}>
    <span>See where</span> <ArrowRight size={16} />
  </button>
</section>

<style>
  .sighting-card {
    margin: 14px 20px 4px;
    padding: 14px 14px 12px;
    border: 1px solid var(--edge);
    border-radius: 14px;
    background: var(--card);
  }
  .sighting-eyebrow {
    margin: 0 0 8px;
    color: var(--rust);
    font-size: 12px;
    font-weight: 900;
    letter-spacing: 0.06em;
    text-transform: uppercase;
  }
  .sighting-head {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  .sighting-art {
    width: 64px;
    height: 64px;
    flex: none;
    border-radius: 50%;
    object-fit: cover;
    box-shadow: inset 0 0 0 1px #64462740;
  }
  .sighting-icon {
    display: grid;
    place-items: center;
    color: var(--forest);
    background: color-mix(in srgb, var(--forest) 12%, transparent);
  }
  h2 {
    margin: 0 0 3px;
    font-size: 20px;
  }
  h2 span {
    font-family: 'Nunito Variable', sans-serif;
    font-size: 15px;
    letter-spacing: 0;
    color: var(--muted);
  }
  .sighting-body {
    display: flex;
    gap: 12px;
    align-items: center;
    margin: 12px 0;
  }
  .sighting-map {
    flex: 0 0 120px;
    width: 120px;
    height: 120px;
  }
  .sighting-trail {
    fill: none;
    stroke: var(--muted);
    stroke-opacity: 0.6;
    stroke-width: 3;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .sighting-stretch {
    fill: none;
    stroke-width: 5;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  .sighting-mark circle {
    stroke: #152b31;
    stroke-width: 1;
  }
  .sighting-mark text {
    fill: #152b31;
    font: 800 8px 'Nunito Variable', sans-serif;
    text-anchor: middle;
  }
  .sighting-stretches {
    flex: 1;
    min-width: 0;
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: 14px;
  }
  .sighting-stretches li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 0;
  }
  .sighting-stretches strong {
    font-variant-numeric: tabular-nums;
  }
  .sighting-note {
    margin: -4px 0 10px;
    color: var(--muted);
    font-size: 12.5px;
    font-weight: 650;
    line-height: 1.35;
  }
  .sighting-card .featured-reports {
    width: 100%;
    margin: 0;
  }
</style>
