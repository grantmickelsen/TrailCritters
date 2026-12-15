<script lang="ts">
  import ExternalLink from '@lucide/svelte/icons/external-link'
  import { patterns, preferences, months, bands } from './model'
  import type { Species, Trail } from './model'
  import { secondaryLayers } from './features'
  export let species: Species
  export let trail: Trail | undefined = undefined
  $: profile = patterns(species, trail?.region)
  $: habitat = trail?.habitats.find((h) => species.habitats[h])
  $: chartDescription = profile.month && months.map((month, i) =>
    profile.month!.support[i] ? month + ' ' + profile.month!.factors[i].toFixed(2) : month + ' no data',
  ).join(', ')
</script>

<section class="identification">
  <i>{species.scientific}</i>
  {#if species.description}<p>{species.description}</p>{/if}
  <h2>Seasonal records</h2>
  <div class="bars" role="img" aria-label={chartDescription
    ? 'Relative seasonal record factors by month. ' + chartDescription
    : 'No monthly record factors available.'}>
    {#each months as month, i}
      {@const supported = profile.month?.support[i]}
      <div
        title={month + (supported ? ' · ' + profile.month!.factors[i].toFixed(2) : ' · No data')}
        aria-hidden="true"
      >
        <span
          class:missing={!supported}
          style:height={(supported ? profile.month!.factors[i] * 44 : 3) + 'px'}
        ></span>{month.slice(0, 3)}
      </div>
    {/each}
  </div>
  <p>
    {profile.month ? 'Most recorded in ' + months[profile.month.best] + '.' : 'Too few records to tell.'}
  </p>
  <h2>Best time</h2>
  <p>{profile.time ? bands[profile.time.best] : 'Too few records to tell.'}</p>
  {#if secondaryLayers}<h2>Weather · group rule</h2>
    <p>{preferences[species.group]}</p>{/if}
  {#if habitat}<h2>Shared habitat</h2>
    <p>{habitat}</p>{/if}
  {#if species.taxon}<a class="text-action" href={species.taxon} target="_blank" rel="noreferrer">
      View on iNaturalist <ExternalLink size={15} />
    </a>{/if}
</section>
