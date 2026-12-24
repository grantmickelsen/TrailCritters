<script lang="ts">
  import Footprints from '@lucide/svelte/icons/footprints'
  import Download from '@lucide/svelte/icons/download'
  import Upload from '@lucide/svelte/icons/upload'
  import { dateLabel } from './model'
  import { download, type Entry } from './storage'
  import { groupEntries } from './app-helpers'

  // Sightings saved on this device, by trail, with import, export and undo.
  export let entries: Entry[]
  export let message: string
  export let removed: Entry | undefined
  export let undoButton: HTMLButtonElement | undefined = undefined
  export let importFile: (file: File) => void
  export let remove: (entry: Entry) => void
  export let undo: () => void
  export let openHikes: () => void
  let file: HTMLInputElement
  $: species = new Set(entries.map((e) => e.speciesId)).size
  $: listGroups = groupEntries(entries)
  function chooseFile() {
    const item = file.files?.[0]
    file.value = ''
    if (item) importFile(item)
  }
</script>

<div class="block">
  <h1 tabindex="-1">Life list</h1>
  <p>
    {entries.length
      ? `${species} species · ${entries.length} ${entries.length === 1 ? 'sighting' : 'sightings'}`
      : 'Choose a species on a trail and tap Spotted it! to save your first sighting on this device.'}
  </p>
  <div class="actions">
    <button onclick={() => file.click()}><Upload size={16} /> Import</button><button
      onclick={() => download(entries)}
    >
      <Download size={16} /> Export
    </button>
    <button onclick={openHikes}><Footprints size={16} /> My hikes</button>
  </div>
  <input
    hidden
    type="file"
    accept="application/json,.json"
    bind:this={file}
    onchange={chooseFile}
  />
  <div role="status">{message}</div>
  {#if removed}
    <button
      class="text-action"
      bind:this={undoButton}
      onclick={undo}
    >Undo</button>
  {/if}
  {#each listGroups as list}
    <h2>{list[0].trailName}</h2>
    {#each list as e}
      <div class="row">
        <span class="grow">
          <strong>{e.speciesName}</strong><small>{dateLabel(e.localDate)}</small>
        </span>
        <button
          class="text-action"
          aria-label={'Remove ' + e.speciesName + ' sighting on ' + dateLabel(e.localDate)}
          onclick={() => remove(e)}
        >Remove</button>
      </div>
    {/each}
  {/each}
</div>
