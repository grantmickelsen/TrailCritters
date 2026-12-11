<script lang="ts">
  import Binoculars from '@lucide/svelte/icons/binoculars'
  import { badge } from './model'
  export let value: number
  $: mark = badge(value)
</script>

<span class="badge">
  {#each Array(mark.icons) as _}<Binoculars size={15} strokeWidth={2.4} />{/each}{mark.label}
</span>
