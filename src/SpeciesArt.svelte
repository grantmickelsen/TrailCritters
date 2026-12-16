<script lang="ts">
  import { art, type Species } from './model'
  import { localMedia } from './app-helpers'
  import WildlifeIcon from './WildlifeIcon.svelte'
  import WildlifeThumbnail from './WildlifeThumbnail.svelte'
  export let species: Species
  export let thumbnailMode: boolean
  $: index = art(species)
  $: photo = localMedia(species)
  $: fallback = thumbnailMode && index === 8
</script>

<span class="art" class:wildlife-thumbnail={!!photo} class:art-placeholder={fallback} aria-hidden="true"
  style:--x={index % 3} style:--y={Math.floor(index / 3)}>
  {#if fallback}<WildlifeIcon group={species.group} size={27} />{/if}
  {#if photo}<WildlifeThumbnail url={photo.url} />{/if}
</span>
