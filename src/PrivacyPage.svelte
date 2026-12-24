<script lang="ts">
  import { secondaryLayers } from './features'

  // Third-party content and the data this browser keeps.
  export let externalContent: boolean
  export let setExternalContent: (enabled: boolean) => void
  export let preferenceMessage: string
  export let clearingGuides: boolean
  export let forgetGuides: () => void
  export let message: string
</script>

<div class="block">
  <h1 tabindex="-1">Privacy</h1>
  <h2>Third-party content</h2>
  <p id="external-content-description">
    OpenFreeMap supplies basemap details for the area you view.{#if secondaryLayers} Open-Meteo receives rounded
    coordinates for your selected trail. NASA receives tile requests near the terrain you
      open.{/if} Some species profiles load photos from credited third-party providers.
      These providers can see your IP address.
  </p>
  <label class="preference">
    <input
      type="checkbox"
      checked={externalContent}
      aria-describedby="external-content-description"
      onchange={(event) => setExternalContent(event.currentTarget.checked)}
    />
    Load third-party content
  </label>
  <p role="status">{preferenceMessage}</p>
  <h2>Data on this device</h2>
  <p>
    Your sightings and recently opened trail guides stay in this browser. You can export
    or remove sightings in Life list. Downloaded map and terrain files may also stay in
    the browser cache for offline use.
  </p>
  <p>
    On Trail mode uses your position only while it is open or recording. Your position, tracks,
    photos and downloaded trails stay in this browser; delete them in My hikes. While you walk or
    save a trail for offline, OpenFreeMap receives requests for the map around it. A saved parking
    spot stays in this browser for up to two weeks. Directions open in Apple Maps or Google Maps,
    which receives the place you’re going. Nothing else is sent to anyone unless you tap Share.
  </p>
  <p>City and ZIP searches are matched in your browser using a downloaded index. If you set a starting area, its approximate map center is saved in this browser.</p>
  <button class="text-action" disabled={clearingGuides} onclick={forgetGuides}>
    Clear saved trail guides
  </button>
  <div role="status">{message}</div>
</div>
