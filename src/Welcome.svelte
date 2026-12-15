<script lang="ts">
  import { onMount, tick } from 'svelte'
  import ArrowLeft from '@lucide/svelte/icons/arrow-left'
  import ArrowRight from '@lucide/svelte/icons/arrow-right'
  import BookOpen from '@lucide/svelte/icons/book-open'
  import MapPin from '@lucide/svelte/icons/map-pin'
  import Mountain from '@lucide/svelte/icons/mountain'
  import Search from '@lucide/svelte/icons/search'
  import { zipCenter } from './place-search'
  import type { Point } from './model'
  import campfire from './campfire-guide.webp'

  export let onFinish: (point?: Point) => void

  let dialog: HTMLDialogElement
  let title: HTMLHeadingElement
  let zipField: HTMLInputElement
  let areaStep = false
  let zip = ''
  let error = ''
  let invalid = false
  let lookup: AbortController | undefined

  onMount(() => {
    const viewport = window.visualViewport
    const positionDialog = () => {
      if (!viewport) return
      dialog.style.setProperty('--viewport-top', `${viewport.offsetTop}px`)
      dialog.style.setProperty('--viewport-height', `${viewport.height}px`)
    }
    positionDialog()
    viewport?.addEventListener('resize', positionDialog)
    viewport?.addEventListener('scroll', positionDialog)
    dialog.showModal()
    title.focus()
    return () => {
      lookup?.abort()
      viewport?.removeEventListener('resize', positionDialog)
      viewport?.removeEventListener('scroll', positionDialog)
    }
  })

  async function step(toArea: boolean) {
    lookup?.abort()
    lookup = undefined
    error = ''
    invalid = false
    areaStep = toArea
    await tick()
    dialog.scrollTop = 0
    title.focus({ preventScroll: true })
  }

  function finish(point?: Point) {
    lookup?.abort()
    dialog.close()
    onFinish(point)
  }

  function rejectZip(message: string) {
    error = message
    invalid = true
    zipField.focus()
  }

  async function locate(event: SubmitEvent) {
    event.preventDefault()
    if (lookup) return
    const code = /^(\d{5})(?:-\d{4})?$/.exec(zip.trim())?.[1]
    if (!code) {
      rejectZip('Enter a five-digit ZIP code.')
      return
    }

    error = ''
    invalid = false
    const request = lookup = new AbortController()
    try {
      const point = await zipCenter(code, request.signal)
      if (request.signal.aborted) return
      lookup = undefined
      if (point) finish(point)
      else rejectZip('That ZIP code isn’t in our California map. Try another or skip.')
    } catch {
      if (request.signal.aborted) return
      lookup = undefined
      error = 'ZIP lookup is unavailable. Try again or skip.'
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="welcome-title"
  oncancel={(event) => {
    event.preventDefault()
    finish()
  }}
>
  <div class="campfire">
    <img src={campfire} alt="" width="960" height="370" />
    <button class="skip" onclick={() => finish()}>Skip</button>
  </div>
  <div class="content">
    <div class="progress">
      <span class="visually-hidden">Step {areaStep ? 2 : 1} of 2</span>
      <span class:current={!areaStep} aria-hidden="true"></span>
      <span class:current={areaStep} aria-hidden="true"></span>
    </div>
    <h1 id="welcome-title" bind:this={title} tabindex="-1">
      {areaStep ? 'Where are we hiking?' : 'Welcome to Trailcritters'}
    </h1>

    {#if areaStep}
      <p>I’ll center your map near your California ZIP code.</p>
      <form onsubmit={locate}>
        <label for="welcome-zip">California ZIP code</label>
        <input
          id="welcome-zip"
          bind:this={zipField}
          bind:value={zip}
          inputmode="numeric"
          autocomplete="postal-code"
          placeholder="e.g. 96150"
          readonly={!!lookup}
          aria-invalid={invalid}
          aria-describedby="zip-feedback"
          oninput={() => {
            error = ''
            invalid = false
          }}
        />
        <p class="feedback" id="zip-feedback" aria-live="polite">{error}</p>
        <div class="welcome-actions">
          <button type="button" class="back" onclick={() => step(false)}><ArrowLeft size={17} /> Back</button>
          <button class="next" disabled={!!lookup} type="submit">
            <MapPin size={18} /> {lookup ? 'Finding your area…' : 'Center my map'}
          </button>
        </div>
      </form>
    {:else}
      <p>I’m a grizzly, and I’ll show you around.</p>
      <ul>
        <li><Search size={18} /> Search for a trail or an animal.</li>
        <li><Mountain size={18} /> Tap a trail to see its wildlife reports.</li>
        <li><BookOpen size={18} /> Save your sightings to your Life list.</li>
      </ul>
      <div class="welcome-actions">
        <button class="next" onclick={() => step(true)}>Continue <ArrowRight size={18} /></button>
      </div>
    {/if}
  </div>
</dialog>

<style>
  dialog {
    --camp-paper: #fff3da;
    --camp-gold: #ffda8d;
    --camp-edge: #536273;
    position: fixed;
    inset: calc(var(--viewport-top, 0px) + var(--viewport-height, 100dvh) / 2) 0 auto;
    transform: translateY(-50%);
    margin: 0 auto;
    width: min(460px, calc(100% - 28px));
    max-height: calc(var(--viewport-height, 100dvh) - 24px);
    padding: 0;
    overflow: auto;
    overscroll-behavior: contain;
    border: 1px solid var(--camp-edge);
    border-radius: 19px;
    color: var(--camp-paper);
    background: #152437;
    box-shadow: 0 24px 72px #080d18a8;
  }
  dialog::backdrop {
    background: #0b1424a8;
  }
  .campfire {
    position: relative;
    background: #182635;
  }
  .campfire img {
    display: block;
    width: 100%;
    height: auto;
  }
  .skip {
    position: absolute;
    top: 8px;
    right: 8px;
    padding: 0 14px;
    border-radius: 22px;
    color: var(--camp-paper);
    background: #152437;
    box-shadow: 0 0 0 1px #fff3da4d;
  }
  .content {
    padding: 20px clamp(18px, 5vw, 26px) 23px;
    background: radial-gradient(ellipse at 48% 0%, #ffd68f16, transparent 73%);
  }
  .progress {
    display: flex;
    gap: 5px;
    margin-bottom: 11px;
  }
  .progress [aria-hidden] {
    width: 15px;
    height: 3px;
    border-radius: 2px;
    background: var(--camp-edge);
  }
  .progress .current {
    background: var(--camp-gold);
  }
  h1 {
    color: var(--camp-gold);
    font-size: clamp(23px, 6vw, 29px);
    outline: none;
  }
  p {
    margin: 8px 0 16px;
  }
  ul {
    display: grid;
    gap: 9px;
    list-style: none;
    padding: 0;
    margin: 0 0 19px;
  }
  li {
    display: flex;
    align-items: center;
    gap: 11px;
  }
  li :global(svg) {
    color: var(--camp-gold);
  }
  label {
    display: block;
    font-weight: 850;
    margin-bottom: 6px;
  }
  input {
    display: block;
    width: 100%;
    min-height: 46px;
    padding: 8px 12px;
    font-size: 16px;
    border: 1px solid #798799;
    border-radius: 9px;
    background: #203348;
  }
  input::placeholder {
    color: #c4cbd1;
  }
  input[aria-invalid='true'] {
    border-color: #ffbd9e;
  }
  .feedback {
    color: #ffbd9e;
    font-size: 14px;
    margin: 0;
  }
  .feedback:not(:empty) {
    margin-top: 6px;
  }
  form .welcome-actions {
    margin-top: 15px;
  }
  .welcome-actions {
    display: flex;
    gap: 9px;
    justify-content: space-between;
  }
  .next {
    flex: 1;
    justify-content: center;
    padding: 0 10px;
    border-radius: 10px;
    background: var(--camp-gold);
    color: #302317;
  }
  .next:disabled {
    text-decoration: none;
  }
  .next:not(:disabled):hover {
    color: #302317;
    background: #ffe9b8;
  }
  .back {
    padding: 0 12px;
    border: 1px solid var(--camp-edge);
    border-radius: 10px;
  }
  .back:hover,
  .skip:hover {
    color: var(--camp-gold);
  }
  button:focus-visible,
  input:focus-visible {
    outline-color: var(--camp-gold);
  }
  .next:focus-visible {
    outline-color: #574130;
  }
</style>
