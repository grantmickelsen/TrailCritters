<script lang="ts">
  import ExternalLink from '@lucide/svelte/icons/external-link'
  import { patterns, preferences, months, bands } from './model'
  import type { Species, Trail } from './model'
  export let species: Species
  export let trail: Trail | undefined = undefined
  $: profile = patterns(species, trail?.region)
  $: habitat = trail?.habitats.find((h) => species.habitats[h])
</script>

<section class="identification">
  <i>{species.scientific}</i>
  <p>{species.description || 'Unavailable'}</p>
  <h3>Seasonal records</h3>
  <div class="bars">
    {#each months as month, i}
      {@const supported = profile.month?.support[i]}
      <div
        title={month + (supported ? '' : ' · No data')}
        aria-label={month + (supported ? '' : ' · No data')}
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
  <h3>Best time</h3>
  <p>{profile.time ? bands[profile.time.best] : 'Too few records to tell.'}</p>
  <h3>Weather · group rule</h3>
  <p>{preferences[species.group]}</p>
  {#if habitat}<h3>Shared habitat</h3>
    <p>{habitat}</p>{/if}
  {#if species.taxon}<a class="text-action" href={species.taxon} target="_blank" rel="noreferrer">
      View on iNaturalist <ExternalLink size={15} />
    </a>{/if}
</section>
