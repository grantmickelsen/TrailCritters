<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { get } from 'svelte/store'
  import ArrowLeftRight from '@lucide/svelte/icons/arrow-left-right'
  import ArrowUp from '@lucide/svelte/icons/arrow-up'
  import BellOff from '@lucide/svelte/icons/bell-off'
  import Camera from '@lucide/svelte/icons/camera'
  import CarIcon from '@lucide/svelte/icons/car'
  import Check from '@lucide/svelte/icons/check'
  import ChevronDown from '@lucide/svelte/icons/chevron-down'
  import ChevronUp from '@lucide/svelte/icons/chevron-up'
  import CloudDownload from '@lucide/svelte/icons/cloud-download'
  import CornerUpLeft from '@lucide/svelte/icons/corner-up-left'
  import CornerUpRight from '@lucide/svelte/icons/corner-up-right'
  import Flag from '@lucide/svelte/icons/flag'
  import Lock from '@lucide/svelte/icons/lock'
  import MapPin from '@lucide/svelte/icons/map-pin'
  import Pause from '@lucide/svelte/icons/pause'
  import PawPrint from '@lucide/svelte/icons/paw-print'
  import Play from '@lucide/svelte/icons/play'
  import Share2 from '@lucide/svelte/icons/share-2'
  import Sunset from '@lucide/svelte/icons/sunset'
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert'
  import Undo2 from '@lucide/svelte/icons/undo-2'
  import X from '@lucide/svelte/icons/x'
  import SunCalc from 'suncalc'
  import SpeciesArt from '../SpeciesArt.svelte'
  import { scoreReports } from '../app-helpers'
  import { sectionAreas } from '../data'
  import { bands, localDate, months, solar, type Meta, type Point, type Reading, type Species, type Trail } from '../model'
  import { displayName } from '../species-list'
  import { readTerrain, type Grid } from '../terrain-data'
  import { car, carFor, declineSaving, destination, directionsUrl, drive, makeDrive, mapsApps } from './drive'
  import ElevationProfile from './ElevationProfile.svelte'
  import { clockLabel, durationLabel, feetLabel, milesLabel, nearLabel, paceLabel, timeLabel } from './format'
  import { getPack, type Pack } from './hike-store'
  import HikeSummary from './HikeSummary.svelte'
  import { currentStretch, likelyHere } from './likely'
  import { deletePack, saveTrail, saving } from './offline-map'
  import {
    addPack, addPhoto, discardHike, facing, finishHike, mark, muteOffRoute, newHike, nextCue, pauseHike, prepareSound,
    record, resumeHike, reverseHike, session, setAutoPause, setAwake, setSound, startCompass, watchPosition,
    type GpsProblem,
  } from './recorder'
  import {
    bearing, compassPoint, gridElevation, makeProfile, makeRoute, meters, nearestOnLines, rotateLoop, secondsAt, type Trip,
  } from './route'
  import { startsAtFarEnd, type Plan } from './plan'
  import TrailMap from './TrailMap.svelte'
  import { elapsedMs, isRough, movingMs, remaining, turnaroundBy, usableAccuracy, type Fix, type Hike } from './tracker'

  // On Trail mode: check the plan, walk it with directions and stats, and keep
  // the result. Recording itself lives in recorder.ts and outlasts this screen.
  export let plan: Plan | undefined
  export let meta: Meta | undefined
  export let dark: boolean
  export let offline: boolean
  export let externalContent: boolean
  export let reading: Reading | undefined
  export let leave: () => void
  /** Adds a sighting to the life list. */
  export let spot: (trail: Trail, species: Species) => Promise<boolean>
  /** Something saved changed: a hike or a downloaded trail. */
  export let onSaved: () => void = () => {}

  let root: HTMLElement, panel = 0, wide = false
  let now = Date.now(), open = false, finished: Hike | undefined
  let message = '', asking: 'finish' | 'discard' | undefined, pocket = false

  // --- Before the hike ---
  let trip: Trip = 'out-back', reverse = false, autoPause = true, sound = true
  let grid: Grid | undefined, here: Fix | undefined, problem: GpsProblem | undefined
  let pack: Pack | undefined, packError = ''
  $: job = plan && $saving[plan.guide.trail.id]
  let starting = false, chosenEnd = false
  // A rough position is shown as an area, and never decides where a walk begins.
  $: rough = isRough(here)
  $: exact = rough ? undefined : here
  const opened = Date.now()
  // Begin at the hiker's end of the trail until they say otherwise.
  $: if (plan && !chosenEnd) reverse = startsAtFarEnd(plan.path, plan.guide.facilities, exact?.point)
  $: planned = plan && makeRoute(plan.path, trip, reverse)
  $: plannedProfile = planned && makeProfile(planned, grid)
  $: away = here && plan ? nearestOnLines(here.point, plan.lines) : undefined
  $: packCurrent = !!pack && (offline || pack.guide.trail.version === plan?.guide.trail.version)
  $: sunset = sunsetAt(($session?.guide ?? plan?.guide)?.trail.anchor, now)
  function sunsetAt(anchor: Point | undefined, at: number) {
    return anchor ? +SunCalc.getTimes(new Date(localDate(at) + 'T20:00Z'), anchor[1], anchor[0]).sunset : 0
  }
  $: planSeconds = plannedProfile && planned ? secondsAt(plannedProfile, planned.length) : 0
  $: endsLate = sunset > now && now + planSeconds * 1000 > sunset

  const sizeLabel = (bytes: number) => (bytes / 1048576).toFixed(1) + ' MB'
  async function download() {
    if (!meta || !plan) return
    const target = plan
    packError = ''
    try {
      const saved = await saveTrail({ meta, guide: target.guide, terrainIds: target.terrainIds, basemap: externalContent })
      pack = saved
      addPack(saved, target.terrainId)
      onSaved()
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      packError = 'Couldn’t save this trail. Check your connection and device storage.'
    }
  }
  function stopSaving() {
    if (plan) declineSaving(plan.guide.trail.id)
    job?.control.abort()
  }
  async function forget() {
    if (!pack) return
    declineSaving(pack.id)
    await deletePack(pack).catch(() => {})
    pack = undefined
    onSaved()
  }
  async function start() {
    if (!plan || starting) return
    starting = true
    prepareSound()
    void startCompass()
    const { guide, name, lines, terrainId } = plan
    // A loop has no fixed start, so it begins where the hiker stands.
    const path = plan.path.kind === 'loop' && exact
      ? { ...plan.path, points: rotateLoop(plan.path.points, exact.point) } : plan.path
    const areas = pack?.areas ?? (meta ? await sectionAreas(meta, guide).catch(() => []) : [])
    const ok = await record(newHike({ trail: guide.trail, name, lines, path, terrainId, trip, reverse, autoPause }),
      { guide, grid: grid ?? pack?.terrain[terrainId], areas, network: pack?.network, here }, sound)
    starting = false
    if (!ok) {
      message = 'A hike is already being recorded in another tab.'
      return
    }
    message = ''
    stopLooking?.()
    if ($drive?.trailId === guide.trail.id) drive.set(undefined)
    // A car left from another day or trail is not where they parked for this one.
    if (!parked) car.set(undefined)
    onSaved()
    void focusHeading()
    // Fork directions come from the same map files as the offline copy.
    if (!pack?.network && !offline) void download()
  }

  // --- Getting there and back to the car ---
  $: far = here && away && away.offset - (rough ? here.accuracy : 0) > 800 ? away.offset : undefined
  $: driveTo = far && plan ? destination(plan, plan.guide.facilities).point : undefined
  function headThere() {
    // The trip bar then waits for them, as it does after Drive there.
    if (plan && driveTo) drive.set(makeDrive(plan, driveTo, mapsApps()[0], plan.optionId))
  }
  $: parked = $session ? carFor($car, $session.hike.lines, now, 14 * 24) : plan ? carFor($car, plan.lines, now, 12) : undefined
  $: place = isRough(fix) ? undefined : fix
  $: toCar = parked && place ? meters(place.point, parked.point) : undefined
  const wayTo = (from: Point, to: Point) => nearLabel(meters(from, to)) + ' ' + compassPoint(bearing(from, to))
  function parkHere() {
    if (!fix || fix.accuracy > usableAccuracy) {
      message = 'Waiting for a better position.'
      return
    }
    car.set({ point: fix.point, time: Date.now() })
    message = 'Parking spot saved.'
  }
  /** How to get back to the car once the hike is over. */
  let carAfter: { point: Point; way: string } | undefined

  // --- On the way ---
  $: hike = $session?.hike
  $: live = $session?.live
  $: cue = $session && nextCue($session)
  $: cueAway = cue && hike ? cue.s - (hike.s ?? 0) : 0
  $: left = $session && remaining($session.hike, $session.route, $session.profile)
  $: moving = hike ? movingMs(hike, now) / 1000 : 0
  $: fix = live?.fix ?? here
  $: weak = !!live?.fix && live.fix.accuracy > usableAccuracy
  $: stale = !!live?.fix && now - live.fix.time > 60_000
  $: facingNow = $facing ?? live?.heading
  $: height = $session && fix && !isRough(fix)
    ? (hike?.elevationSource === 'gps' ? fix.altitude : gridElevation($session.grid, fix.point) ?? fix.altitude)
    : undefined
  $: warning = !!live?.offRoute && !live.muted
  $: strayed = !!live?.nearest && !!fix && (live.offRoute || !hike?.joined)
  $: backBearing = strayed && fix && live?.nearest ? bearing(fix.point, live.nearest.point) : 0
  $: turnBy = $session ? turnaroundBy($session.hike, $session.route, $session.profile, now, sunset) : undefined
  $: finishAt = now + (left?.seconds ?? 0) * 1000
  $: late = !!left && sunset > now && finishAt > sunset
  $: clock = $session && solar(now, $session.guide.trail.anchor)
  $: onStretch = currentStretch($session?.areas ?? [], fix?.point)
  $: likely = $session
    ? likelyHere(scoreReports($session.guide, $session.guide.trail.rows, now, reading), onStretch) : []
  $: ahead = $session && hike?.joined ? $session.cues.filter((item) => item.s > (hike!.s ?? 0) + 5) : []
  let spotted = new Set<string>()

  async function finishNow() {
    asking = undefined
    carAfter = parked && place && toCar! > 30 ? { point: parked.point, way: wayTo(place.point, parked.point) } : undefined
    finished = await finishHike()
    if (!finished) message = 'Couldn’t save this hike. Free up some storage and try again; recording continues.'
    else {
      onSaved()
      await focusHeading()
    }
  }
  async function discardNow() {
    asking = undefined
    await discardHike()
    onSaved()
    leave()
  }
  function addMark() {
    message = mark('mark', 'Mark at ' + timeLabel(Date.now())) ? 'Spot marked.' : 'Waiting for your position.'
  }
  async function photo(event: Event & { currentTarget: HTMLInputElement }) {
    const file = event.currentTarget.files?.[0]
    event.currentTarget.value = ''
    if (!file) return
    try {
      message = (await addPhoto(file)) ? 'Photo added.' : 'Waiting for your position.'
    } catch {
      message = 'Couldn’t save the photo. Check your device storage.'
    }
  }
  async function saw(species: Species) {
    if (!$session || !(await spot($session.guide.trail, species))) {
      message = 'Couldn’t save this sighting. Check your device storage.'
      return
    }
    mark('sighting', displayName(species))
    spotted = new Set(spotted).add(species.id)
    message = displayName(species) + ' added to your life list.'
  }
  async function sharePosition() {
    if (!fix || !hike) return
    const [lng, lat] = fix.point
    const text = `I’m hiking ${hike.trailName}. At ${timeLabel(fix.time)} I was ${isRough(fix) ? 'within ' + nearLabel(fix.accuracy) + ' of ' : ''}here: ` +
      `https://maps.google.com/?q=${lat.toFixed(5)},${lng.toFixed(5)}` +
      (hike.joined ? ` I expect to finish around ${timeLabel(finishAt)}.` : '')
    try {
      if (navigator.share) await navigator.share({ text })
      else {
        await navigator.clipboard.writeText(text)
        message = 'Your position is copied. Paste it into a message.'
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) message = 'Couldn’t share your position.'
    }
  }

  // Pocket mode: a dark screen that ignores stray touches but keeps the page, and so the GPS, running.
  let holding: number | undefined
  const hold = () => (holding = window.setTimeout(() => (pocket = false), 800))
  const letGo = () => clearTimeout(holding)

  async function focusHeading() {
    await tick()
    root?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
  }
  let stopLooking: (() => void) | undefined
  onMount(() => {
    const timer = window.setInterval(() => (now = Date.now()), 1000)
    const size = matchMedia('(min-width: 768px)')
    const resize = () => (wide = size.matches)
    resize()
    size.addEventListener('change', resize)
    void focusHeading()
    const control = new AbortController()
    if (plan && !$session) {
      const { guide, terrainId } = plan
      stopLooking = watchPosition((found) => {
        here = found
        problem = undefined
      }, (reason) => (problem = reason))
      void getPack(guide.trail.id).catch(() => undefined).then(async (saved) => {
        pack = saved
        // Drive there may still be saving this trail.
        if (get(saving)[guide.trail.id]) void download()
        grid = saved?.terrain[terrainId] ??
          (await readTerrain({ id: terrainId, version: guide.trail.version }, control.signal).catch(() => undefined))
      })
    }
    return () => {
      clearInterval(timer)
      clearTimeout(holding)
      size.removeEventListener('change', resize)
      stopLooking?.()
      control.abort()
    }
  })
  const problems: Record<GpsProblem, string> = {
    denied: 'Location is off. Allow it for this site in your browser, and for your browser in your phone’s settings.',
    unavailable: 'This device can’t find its position.',
    waiting: 'Looking for GPS. Open sky helps.',
  }
  /** Only the hiker can turn precise location on, and each kind of device hides it somewhere else. */
  function preciseHelp(agent = navigator.userAgent) {
    if (/iPhone|iPad/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1)) {
      return 'In Settings, open Privacy & Security, then Location Services, then your browser, and turn on Precise Location.'
    }
    if (/Android/.test(agent)) return 'In Settings, open Location, then App permissions, then your browser, and turn on Use precise location.'
    return 'Most computers have no GPS and guess from Wi-Fi or your internet connection. Open this trail on your phone to hike it.'
  }
  function key(event: KeyboardEvent) {
    if (event.key !== 'Escape' || pocket) return
    event.preventDefault()
    if (asking) asking = undefined
    else leave()
  }
</script>

<svelte:window onkeydown={key} />

<div class="on-trail" role="dialog" aria-modal="true" aria-label="On trail" bind:this={root}>
  {#if finished}
    <div class="summary">
      <button class="text-action" onclick={leave}><Check size={18} /> Done</button>
      <p class="saved" role="status">Hike saved on this device.</p>
      {#if carAfter}
        <p class="car"><CarIcon size={18} /><span>Your car is {carAfter.way}.</span>
          <a href={directionsUrl(mapsApps()[0], carAfter.point, 'foot')} target="_blank" rel="noreferrer">Walk there</a></p>
      {/if}
      <HikeSummary hike={finished} onChanged={onSaved} onDeleted={() => { onSaved(); leave() }} />
    </div>
  {:else if $session && hike && live && left}
    <TrailMap lines={hike.lines} route={$session.route} s={hike.s ?? 0} track={hike.track} {fix}
      heading={facingNow} backTo={strayed ? live.nearest?.point : undefined} facilities={$session.guide.facilities}
      waypoints={hike.waypoints} car={parked?.point} grid={$session.grid} {dark} basemap={externalContent} covered={wide ? 0 : panel} following />
    <div class="top">
      <button class="round" aria-label="Back to the field guide. Recording continues." onclick={leave}>
        <ChevronDown size={22} />
      </button>
      <div class="banner" class:alert={warning} role={warning ? 'alert' : undefined}>
        {#if $session.problem === 'denied' || $session.problem === 'unavailable'}
          <TriangleAlert size={24} /><span><strong>No position</strong><small>{problems[$session.problem]}</small></span>
        {:else if !live.fix}
          <TriangleAlert size={24} /><span><strong>Looking for GPS</strong><small>Open sky helps.</small></span>
        {:else if strayed && live.nearest}
          <i class="arrow" style:rotate={backBearing - (facingNow ?? 0) + 'deg'}><ArrowUp size={26} /></i>
          <span><strong>{live.offRoute ? 'You’re off the trail' : 'Head to the trail'}</strong>
            <small>{nearLabel(live.nearest.offset)} {compassPoint(backBearing)}</small></span>
          {#if warning}<button class="mute" onclick={muteOffRoute}><BellOff size={17} /> Mute</button>{/if}
        {:else if cue}
          {#if cue.kind === 'left'}<CornerUpLeft size={26} />{:else if cue.kind === 'right'}<CornerUpRight size={26} />
          {:else if cue.kind === 'turnaround'}<Undo2 size={26} />{:else if cue.kind === 'end'}<Flag size={24} />
          {:else if cue.kind === 'place'}<MapPin size={24} />{:else}<ArrowUp size={26} />{/if}
          <span><strong>{cue.text}</strong><small>{cueAway < 15 ? 'Now' : 'In ' + nearLabel(cueAway)}</small></span>
        {:else if hike.joined}
          <Flag size={24} /><span><strong>You’ve reached the end</strong><small>{parked && place && toCar! > 30 ? 'Your car is ' + wayTo(place.point, parked.point) + '. ' : ''}Finish to save your hike.</small></span>
        {:else}<TriangleAlert size={24} /><span><strong>Weak GPS</strong><small>Waiting for a better position.</small></span>{/if}
      </div>
    </div>
    {#if weak || stale || $session.unsaved}
      <p class="chip" role="status">
        {$session.unsaved ? 'This hike isn’t being saved. Check your device storage.'
          : stale ? 'No new position for ' + durationLabel((now - live.fix!.time) / 1000)
          : 'Weak GPS · within ' + nearLabel(live.fix!.accuracy)}
      </p>
    {/if}
    <section class="panel" bind:clientHeight={panel} aria-label="Hike">
      <div class="grip">
        <h1 tabindex="-1">{hike.trailName}</h1>
        <small>{hike.status === 'paused' ? 'Paused' : 'Recording'}</small>
        <button class="more" aria-expanded={open} aria-controls="hike-details" onclick={() => (open = !open)}>
          {#if open}Less <ChevronDown size={18} />{:else}More <ChevronUp size={18} />{/if}
        </button>
      </div>
      <dl class="hike-stats" class:paused={hike.status === 'paused'}>
        <div><dt>Distance</dt><dd>{milesLabel(hike.distance)} <small>mi</small></dd></div>
        <div><dt>Moving time</dt><dd>{clockLabel(moving)}</dd></div>
        <div><dt>Climbed</dt><dd>{hike.elevationSource ? feetLabel(hike.climb.gain) : '–'} <small>ft</small></dd></div>
        <div><dt>Left</dt><dd>{milesLabel(left.meters)} <small>mi</small></dd></div>
        <div><dt>Finish around</dt><dd class:late>{timeLabel(finishAt)}</dd></div>
        <div><dt>Pace</dt><dd>{paceLabel(hike.distance, moving)} <small>/mi</small></dd></div>
      </dl>
      <p class="daylight" class:late={late || (turnBy !== undefined && turnBy < now)}>
        <Sunset size={17} />
        {#if sunset <= now}Sunset was {timeLabel(sunset)}
        {:else if turnBy !== undefined && turnBy < now}Turn around now to be back before sunset, {timeLabel(sunset)}
        {:else if turnBy !== undefined}Sunset {timeLabel(sunset)} · turn around by {timeLabel(turnBy)}
        {:else if late}At this pace you’ll finish after sunset, {timeLabel(sunset)}
        {:else}Sunset {timeLabel(sunset)}{/if}
      </p>
      {#if asking}
        <div class="ask" role="group" aria-label={asking === 'finish' ? 'Finish this hike?' : 'Discard this hike?'}>
          <strong>{asking === 'finish' ? 'Finish this hike?' : 'Discard this hike? Its track and photos are deleted.'}</strong>
          <div class="controls">
            <button onclick={() => (asking = undefined)}>Keep going</button>
            <button class="primary" onclick={asking === 'finish' ? finishNow : discardNow}>
              {asking === 'finish' ? 'Finish and save' : 'Discard'}
            </button>
          </div>
        </div>
      {:else}
        <div class="controls">
          <button class="icon" onclick={addMark}><MapPin size={20} />Mark</button>
          <label class="icon">
            <Camera size={20} />Photo<input type="file" accept="image/*" capture="environment" onchange={photo} />
          </label>
          {#if hike.status === 'recording'}
            <button class="primary" onclick={pauseHike}><Pause size={19} />Pause</button>
            <button class="icon" onclick={() => (pocket = true)}><Lock size={20} />Pocket</button>
          {:else}
            <button class="primary" onclick={resumeHike}><Play size={19} />Resume</button>
          {/if}
          <button class="icon" onclick={() => (asking = 'finish')}><Flag size={20} />Finish</button>
        </div>
      {/if}
      <p class="message" role="status">{message}</p>
      <div id="hike-details" hidden={!open && !wide}>
        {#if parked}
          <p class="car"><CarIcon size={18} /><span>{place ? 'Your car is ' + wayTo(place.point, parked.point) : 'Parking spot saved'}</span></p>
        {/if}
        <ElevationProfile profile={$session.profile} s={hike.s} />
        {#if !hike.path.whole}
          <p class="note">This trail branches. Distance left follows its longest way through.</p>
        {/if}
        {#if likely.length && clock}
          <h2>Likely here now</h2>
          <p class="note">
            {onStretch ? onStretch.label + ' · ' : ''}{months[clock.month]} · {bands[clock.band]}. From past reports, not live sightings.
          </p>
          {#each likely as row (row.species_id)}
            <div class="row">
              <SpeciesArt species={row.s} />
              <span class="grow"><strong>{displayName(row.s)}</strong>
                <small>{row.onStretch ? 'Reported on this stretch' : 'Reported on this trail'}</small></span>
              <button class="spot" disabled={!fix} onclick={() => saw(row.s)}>
                {#if spotted.has(row.species_id)}<Check size={16} /> Spotted{:else}<PawPrint size={16} /> Spotted it{/if}
              </button>
            </div>
          {/each}
        {/if}
        <h2>Coming up</h2>
        {#if !$session.forksKnown}
          <p class="note">
            {$saving[hike.trailId] ? 'Loading fork directions…'
              : 'Fork directions aren’t available for this trail. Check the map at junctions.'}
          </p>
        {/if}
        <ol>
          {#each ahead.slice(0, 12) as item (item)}
            <li><span>{item.text}</span><small>{nearLabel(item.s - (hike.s ?? 0))}</small></li>
          {/each}
        </ol>
        <h2>GPS and settings</h2>
        <dl class="details">
          <dt>Elevation</dt><dd>{height === undefined ? '–' : feetLabel(height) + ' ft'}</dd>
          <dt>Total time</dt><dd>{clockLabel(elapsedMs(hike, now) / 1000)}</dd>
          <dt>Position</dt><dd>{fix ? fix.point[1].toFixed(5) + ', ' + fix.point[0].toFixed(5) : '–'}</dd>
          <dt>Accuracy</dt><dd>{fix ? nearLabel(fix.accuracy) : '–'}</dd>
        </dl>
        <label class="preference">
          <input type="checkbox" checked={hike.autoPause} onchange={(event) => setAutoPause(event.currentTarget.checked)} />
          Auto-pause when I stop
        </label>
        <label class="preference">
          <input type="checkbox" checked={$session.sound} onchange={(event) => setSound(event.currentTarget.checked)} />
          Sound alerts
        </label>
        <label class="preference">
          <input type="checkbox" checked={$session.awake} onchange={(event) => setAwake(event.currentTarget.checked)} />
          Keep the screen on
        </label>
        <p class="note">
          Browsers stop GPS while the phone is locked, so use Pocket instead of the lock button. If the phone does
          lock, the gap is filled in along the trail.
        </p>
        <div class="actions">
          <button onclick={sharePosition} disabled={!fix}><Share2 size={16} /> Share my position</button>
          <button onclick={parkHere} disabled={!fix}><CarIcon size={16} /> {parked ? 'Move car here' : 'I parked here'}</button>
          <button onclick={reverseHike}><ArrowLeftRight size={16} /> Reverse route</button>
          <button onclick={() => (asking = 'discard')}><X size={16} /> Discard hike</button>
        </div>
      </div>
    </section>
    {#if pocket}
      <div class="pocket" role="group" aria-label="Pocket mode">
        <strong>{milesLabel(hike.distance)} mi</strong>
        <span>{clockLabel(moving)}</span>
        <p role={warning ? 'alert' : undefined}>
          {warning ? 'You’re off the trail' : cue ? cue.text + (cueAway < 15 ? '' : ' in ' + nearLabel(cueAway)) : ''}
        </p>
        <button onpointerdown={hold} onpointerup={letGo} onpointerleave={letGo} onpointercancel={letGo}
          oncontextmenu={(event) => event.preventDefault()}
          onclick={(event) => { if (event.detail === 0) pocket = false }}><Lock size={19} /> Hold to unlock</button>
      </div>
    {/if}
  {:else if plan && planned && plannedProfile}
    <TrailMap lines={plan.lines} route={planned} fix={here} facilities={plan.guide.facilities} car={parked?.point} {grid} {dark}
      basemap={externalContent} covered={wide ? 0 : panel} />
    <div class="top"><button class="round" aria-label="Close" onclick={leave}><X size={22} /></button></div>
    <section class="panel setup" bind:clientHeight={panel} aria-label="Before you start">
      <h1 tabindex="-1">{plan.name}</h1>
      <div class="tabs" role="group" aria-label="Trip">
        {#if plan.path.kind === 'line'}
          <button class:active={trip === 'out-back'} aria-pressed={trip === 'out-back'} onclick={() => (trip = 'out-back')}>
            Out and back
          </button>
          <button class:active={trip === 'one-way'} aria-pressed={trip === 'one-way'} onclick={() => (trip = 'one-way')}>
            One way
          </button>
        {/if}
        <button onclick={() => { chosenEnd = true; reverse = !reverse }}>
          <ArrowLeftRight size={15} /> {plan.path.kind === 'line' ? 'Start at the other end' : 'Other direction'}
        </button>
      </div>
      <dl class="hike-stats">
        <div><dt>Distance</dt><dd>{milesLabel(planned.length)} <small>mi</small></dd></div>
        <div><dt>Climb</dt><dd>{plannedProfile.gain === undefined ? '–' : feetLabel(plannedProfile.gain)} <small>ft</small></dd></div>
        <div><dt>Walking time</dt><dd>{durationLabel(planSeconds)}</dd></div>
      </dl>
      <ElevationProfile profile={plannedProfile} />
      {#if !plan.path.whole}
        <p class="note">This trail branches. The plan follows its longest way through.</p>
      {/if}
      <p class="daylight" class:late={endsLate}>
        <Sunset size={17} />
        {sunset <= now ? 'Sunset was ' + timeLabel(sunset) : 'Sunset ' + timeLabel(sunset) + (endsLate ? ', before you’d finish' : '')}
      </p>
      <div class="offline-row">
        {#if job}
          <span class="grow">Saving for offline… {Math.round(job.progress * 100)}%</span>
          <button class="text-action" onclick={stopSaving}>Cancel</button>
        {:else if pack && packCurrent}
          <span class="grow"><Check size={16} /> Saved for offline{pack.zoom ? '' : ', without the map'} · {sizeLabel(pack.bytes)}</span>
          {#if !pack.zoom && !offline && externalContent}<button class="text-action" onclick={download}>Get map</button>{/if}
          <button class="text-action" onclick={forget}>Remove</button>
        {:else}
          <button class="text-action" disabled={offline || !meta} onclick={download}>
            <CloudDownload size={18} /> {pack ? 'Update offline copy' : 'Save for offline'}
          </button>
        {/if}
      </div>
      {#if packError}<p class="late" role="alert">{packError}</p>{/if}
      {#if !problem && here && rough}
        <p class="note rough" role="status">
          <strong>Your device gave only a rough location, good to about {nearLabel(here.accuracy)}.</strong>
          {now - opened < 10_000 ? 'Looking for a better one…' : preciseHelp()}
        </p>
      {/if}
      {#if problem}<p class="late" role="status">{problems[problem]}</p>
      {:else if far && driveTo}
        <p class="note away" role="status"><span>You’re {rough ? 'about ' : ''}{nearLabel(far)} from this trail.</span>
          <a href={directionsUrl(mapsApps()[0], driveTo)} target="_blank" rel="noreferrer" onclick={headThere}>Directions</a></p>
      {:else if parked}
        <p class="car"><CarIcon size={18} /><span>Parking spot saved at {timeLabel(parked.time)}</span>
          <button class="text-action" onclick={() => { car.set(undefined); message = '' }}>Remove</button></p>
      {:else if exact}
        <p class="car"><CarIcon size={18} /><span>At your car now?</span>
          <button class="text-action" onclick={parkHere}>Save parking spot</button></p>
      {/if}
      <label class="preference"><input type="checkbox" bind:checked={autoPause} /> Auto-pause when I stop</label>
      <label class="preference"><input type="checkbox" bind:checked={sound} /> Sound alerts</label>
      <button class="primary wide" disabled={starting || problem === 'denied'} onclick={start}><Play size={19} />Start hike</button>
      <p class="note">Your position and track stay on this device. Keep this page open while you walk.</p>
      <p role="status">{message}</p>
    </section>
  {/if}
</div>

<style>
  .on-trail { position: absolute; inset: 0; z-index: 8; background: var(--paper); }
  h1 { font-size: 20px; }
  h2 { font-size: 18px; margin: 18px 0 6px; }
  .top {
    position: absolute;
    top: calc(12px + env(safe-area-inset-top));
    left: 12px;
    right: 12px;
    display: flex;
    gap: 10px;
    align-items: center;
    pointer-events: none;
  }
  .top > * { pointer-events: auto; }
  .round { width: 46px; height: 46px; flex: none; border: 1.5px solid var(--ink); border-radius: 50%; background: var(--paper); }
  .banner {
    display: flex;
    flex: 1;
    align-items: center;
    gap: 11px;
    min-height: 56px;
    max-width: 440px;
    padding: 8px 14px;
    border-radius: 14px;
    background: #284f40;
    color: #fff9e7;
    box-shadow: 0 3px 12px #0004;
  }
  .banner span { flex: 1; min-width: 0; line-height: 1.25; }
  .banner strong { display: block; font-size: 16px; }
  .banner small { color: inherit; }
  .banner.alert { background: #97241a; }
  .arrow { display: grid; }
  .mute { padding: 0 12px; border: 1px solid #fff9; border-radius: 10px; }
  .mute:not(:disabled):hover { color: inherit; }
  .chip {
    position: absolute;
    top: calc(80px + env(safe-area-inset-top));
    left: 68px;
    margin: 0;
    padding: 5px 12px;
    border: 1px solid var(--ink);
    border-radius: 999px;
    background: var(--card);
    font-size: 13px;
  }
  .panel {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    max-height: 78%;
    padding: 6px 16px calc(10px + env(safe-area-inset-bottom));
    overflow: auto;
    overscroll-behavior: contain;
    border: 1px solid var(--ink);
    border-bottom: 0;
    border-radius: 21px 21px 0 0;
    background: var(--paper);
    box-shadow: 0 -4px 22px #18221126;
  }
  .setup { max-height: 70%; padding-top: 16px; }
  .setup h1 { margin-bottom: 10px; }
  .grip { display: flex; align-items: center; gap: 10px; }
  .grip h1 { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .more { font-size: 14px; }
  .paused { opacity: 0.6; }
  .late { color: var(--rust); font-weight: 800; }
  .daylight { display: flex; align-items: center; gap: 7px; margin: 8px 0; font-size: 14px; }
  .controls { display: flex; align-items: stretch; gap: 8px; margin: 10px 0 4px; }
  .controls > * { flex: 1; min-height: 52px; border-radius: 12px; }
  .controls .primary { flex: 1.6; padding: 0 10px; }
  .icon, .ask button:not(.primary) { border: 1px solid var(--edge); background: var(--card); }
  .icon {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    font-size: 12px;
    font-weight: 800;
    cursor: pointer;
  }
  .icon input { position: absolute; width: 1px; height: 1px; opacity: 0; }
  .icon:has(input:focus-visible) { outline: 3px solid var(--rust); }
  .ask { margin-top: 10px; }
  .message { min-height: 20px; margin: 4px 0 0; font-size: 13px; text-align: center; }
  .note { margin: 4px 0 8px; color: var(--muted); font-size: 13px; }
  .rough strong { color: var(--rust); }
  .car, .away { display: flex; align-items: center; gap: 8px; min-height: 44px; margin: 0; font-size: 14px; }
  .car span, .away span { flex: 1; }
  .car a, .away a { padding: 11px 0; color: var(--forest); font-weight: 800; }
  ol { margin: 0; padding: 0; list-style: none; }
  li { display: flex; justify-content: space-between; gap: 12px; padding: 7px 0; border-bottom: 1px solid var(--edge); }
  li small { flex: none; }
  .details { display: grid; grid-template-columns: auto 1fr; gap: 4px 16px; margin: 0; font-size: 14px; }
  .details dt { color: var(--muted); }
  .details dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
  .actions { flex-wrap: wrap; }
  .spot { padding: 0 10px; border: 1px solid var(--edge); border-radius: 11px; background: var(--card); font-size: 13px; }
  .offline-row { display: flex; align-items: center; gap: 12px; min-height: 44px; font-size: 14px; }
  .offline-row span { display: flex; align-items: center; gap: 6px; }
  .pocket {
    position: absolute;
    inset: 0;
    z-index: 2;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 10px;
    background: #000;
    color: #a8a293;
    text-align: center;
    touch-action: none;
    user-select: none;
  }
  .pocket strong { font-size: 44px; font-variant-numeric: tabular-nums; }
  .pocket span { font-size: 24px; font-variant-numeric: tabular-nums; }
  .pocket p { min-height: 24px; max-width: 280px; }
  .pocket button { margin-top: 40px; padding: 14px 26px; border: 1px solid #6b675c; border-radius: 999px; -webkit-touch-callout: none; }
  .summary { height: 100%; max-width: 520px; margin: auto; padding: calc(14px + env(safe-area-inset-top)) 20px 30px; overflow: auto; }
  .saved { margin: 4px 0 12px; color: var(--forest); font-weight: 800; }
  @media (min-width: 768px) {
    .panel { right: auto; top: 0; width: 380px; max-height: none; border-width: 0 1.5px 0 0; border-radius: 0; }
    .on-trail :global(.trail-map) { left: 380px; }
    .top { left: 394px; }
    .chip { left: 450px; }
    .more { display: none; }
  }
</style>
