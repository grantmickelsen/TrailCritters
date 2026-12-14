<script lang="ts">
  import type { Hike, HikeOption } from './model'

  export let hike: Hike
  export let option: HikeOption | undefined
  export let select: (id: string) => void
  export let details = true

  $: segments = [...new Set(option?.steps.map((step) => step.replace(/^-/, '')))]
  $: profile = option?.profile ?? []
  $: low = Math.min(...profile)
  $: high = Math.max(...profile)
  $: trace = profile.map((elevation, i) =>
    `${(i * 300) / (profile.length - 1)},${50 - ((elevation - low) * 46) / (high - low || 1)}`,
  ).join(' ')
</script>

<section class="hike-options" aria-label={hike.title}>
  <label>
    <span>{hike.title}</span>
    <select value={option?.id ?? ''} onchange={(event) => select(event.currentTarget.value)}>
      <option value="">Full named trail</option>
      {#each hike.options as choice (choice.id)}
        <option value={choice.id}>{choice.title}</option>
      {/each}
    </select>
  </label>
  {#if option && details}
    <div class="hike-facts" aria-live="polite">
      <span>{(option.length_m / 1609.344).toFixed(1)} mi · {option.id === 'loop' ? 'round trip' : 'one way'}</span>
      {#if option.gain_m !== null}<span>{Math.round(option.gain_m / 0.3048).toLocaleString()} ft ascent</span>{/if}
    </div>
    {#if profile.length > 1}
      <figure class="route-profile">
        <svg viewBox="0 0 300 53" preserveAspectRatio="none" role="img"
          aria-label={`Elevation profile from ${Math.round(low / 0.3048).toLocaleString()} to ${Math.round(high / 0.3048).toLocaleString()} feet`}>
          <polyline fill="none" stroke="currentColor" stroke-width="2"
            vector-effect="non-scaling-stroke" points={trace} />
        </svg>
        <figcaption>Elevation profile</figcaption>
      </figure>
    {/if}
    <div class="hike-features">
      <span><i></i> Shared approach · {hike.segments.shared.feature}</span>
      {#each segments.filter((key) => key !== 'shared') as key (key)}
        <span>{hike.segments[key].feature}</span>
      {/each}
    </div>
    <a href={hike.source}>National Park Service route information</a>
  {/if}
</section>

<style>
  .hike-options {
    display: grid;
    gap: .65rem;
    padding-block: .85rem;
    margin-block: .55rem;
    border-block: 1px solid color-mix(in srgb, currentColor 20%, transparent);
  }
  label { display: grid; gap: .35rem; font-weight: 750; }
  select { width: 100%; padding: .55rem .65rem; font: inherit; color: inherit; border-radius: .55rem; }
  .hike-facts { display: flex; flex-wrap: wrap; gap: .35rem 1rem; font-weight: 750; }
  .route-profile { margin: 0; }
  .route-profile svg { display: block; width: 100%; height: 3rem; color: var(--rust); }
  .route-profile figcaption, a { font-size: .85rem; }
  .hike-features { display: grid; gap: .2rem; }
  i { display: inline-block; width: .9em; height: .23em; border-radius: .2em; background: var(--shared-trail); vertical-align: .2em; }
</style>
