<script lang="ts">
  import type { Species } from './model'
  import { localMedia } from './app-helpers'
  import WildlifeIcon from './WildlifeIcon.svelte'
  import WildlifeThumbnail from './WildlifeThumbnail.svelte'

  // The species' photo over its group icon, which shows when there is no photo.
  export let species: Species
  $: photo = localMedia(species)
</script>

<span class="art" class:wildlife-thumbnail={!!photo} aria-hidden="true">
  <WildlifeIcon group={species.group} size={27} />
  {#if photo}<WildlifeThumbnail url={photo.url} />{/if}
</span>
