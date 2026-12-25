import { get, writable } from 'svelte/store'
import type { Guide, Point, ReportArea } from '../model'
import type { Grid } from '../terrain-data'
import { findForks, makeCues, type Cue } from './cues'
import { deleteHike, saveHike, savePhoto, unfinishedHike, type Pack } from './hike-store'
import { makeProfile, makeRoute, matchRoute, type HikePath, type Profile, type Route, type Trip } from './route'
import { addFix, finish, freshLive, isRough, pause, resume, type Fix, type Hike, type Live, type Waypoint } from './tracker'

// The hike in progress. It lives outside the screens, so recording goes on
// while the hiker looks at the field guide, and it is saved as it goes, so a
// closed tab or a dead battery loses at most a few seconds.

export type GpsProblem = 'denied' | 'unavailable' | 'waiting'
export type Session = {
  hike: Hike
  live: Live
  route: Route
  profile: Profile
  grid?: Grid
  cues: Cue[]
  /** False when the basemap can't tell where this trail forks. */
  forksKnown: boolean
  guide: Guide
  areas: ReportArea[]
  problem?: GpsProblem
  /** The hike could not be saved on this device. */
  unsaved: boolean
  sound: boolean
  awake: boolean
}
export const session = writable<Session | undefined>()

/** Whether this visit has had a position, for browsers that won't say permission was given. */
export let located = false
/** Watches the position until the returned function is called. */
export function watchPosition(onFix: (fix: Fix) => void, onProblem: (problem: GpsProblem) => void) {
  if (!('geolocation' in navigator)) {
    onProblem('unavailable')
    return () => {}
  }
  const id = navigator.geolocation.watchPosition(({ coords, timestamp }) => {
    located = true
    onFix({
      point: [coords.longitude, coords.latitude], accuracy: coords.accuracy,
      altitude: coords.altitude ?? undefined, time: timestamp,
    })
  }, (error) => onProblem(error.code === error.PERMISSION_DENIED ? 'denied'
    : error.code === error.TIMEOUT ? 'waiting' : 'unavailable'),
  { enableHighAccuracy: true, maximumAge: 0, timeout: 30_000 })
  return () => navigator.geolocation.clearWatch(id)
}

/** Which way the phone points, from its compass. Undefined until it reports one. */
export const facing = writable<number | undefined>()
let compassOn = false
/** Must run from a tap: iPhones ask before sharing the compass. */
export async function startCompass() {
  if (compassOn || typeof DeviceOrientationEvent === 'undefined') return
  compassOn = true
  try {
    const ask = (DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }).requestPermission
    if (ask && (await ask.call(DeviceOrientationEvent)) !== 'granted') return
  } catch {
    return
  }
  let shown = 0
  const read = (event: DeviceOrientationEvent) => {
    const apple = (event as unknown as { webkitCompassHeading?: number }).webkitCompassHeading
    const degrees = apple ?? (event.absolute && event.alpha !== null ? 360 - event.alpha : undefined)
    if (degrees === undefined || event.timeStamp - shown < 200) return
    shown = event.timeStamp
    facing.set((degrees + (screen.orientation?.angle ?? 0)) % 360)
  }
  const type = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation'
  window.addEventListener(type as 'deviceorientation', read)
}

let audio: AudioContext | undefined
function alertHiker(current: Session, urgent: boolean) {
  navigator.vibrate?.(urgent ? [300, 150, 300, 150, 300] : 200)
  if (!current.sound || !audio) return
  for (const [i, pitch] of (urgent ? [660, 520, 660, 520] : [660, 880]).entries()) {
    const tone = audio.createOscillator(), volume = audio.createGain(), at = audio.currentTime + i * 0.22
    tone.frequency.value = pitch
    volume.gain.setValueAtTime(0.25, at)
    volume.gain.exponentialRampToValueAtTime(0.001, at + 0.2)
    tone.connect(volume).connect(audio.destination)
    tone.start(at)
    tone.stop(at + 0.2)
  }
}

let stopWatch: (() => void) | undefined
let wakeLock: WakeLockSentinel | undefined
let releaseTab: (() => void) | undefined
let savedAt = 0
let network: Pack['network']
const announced = new Set<Cue>()
const announceWithin = 50

async function save(current: Session) {
  savedAt = Date.now()
  try {
    await saveHike(current.hike)
    current.unsaved = false
  } catch {
    current.unsaved = true
  }
}
function update(change?: (current: Session) => void, persist = false) {
  const current = get(session)
  if (!current) return
  change?.(current)
  session.set(current)
  if (persist) void save(current).then(() => get(session) === current && session.set(current))
}

async function keepAwake() {
  const current = get(session)
  if (!current?.awake || current.hike.status === 'done' || document.hidden || (wakeLock && !wakeLock.released)) return
  try {
    wakeLock = await navigator.wakeLock?.request('screen')
  } catch {
    // The phone can refuse, for example in low power mode. Recording still works while the screen is on.
  }
}
function onVisibility() {
  const current = get(session)
  if (!current) return
  if (document.hidden) void save(current)
  else void keepAwake()
}

function receive(fix: Fix) {
  update((current) => {
    const { hike, live, route, grid, cues } = current
    current.problem = undefined
    const wasOff = live.offRoute
    addFix(hike, live, route, grid, fix)
    if (hike.status !== 'recording') return
    if (live.offRoute && !wasOff && !live.muted) alertHiker(current, true)
    const next = nextCue(current)
    if (next && next.kind !== 'straight' && !live.offRoute && next.s - (hike.s ?? 0) <= announceWithin && !announced.has(next)) {
      announced.add(next)
      alertHiker(current, false)
    }
    // A single upcoming cue is enough state; passing it again after turning back should speak again.
    for (const cue of announced) if (Math.abs(cue.s - (hike.s ?? 0)) > 200 || !cues.includes(cue)) announced.delete(cue)
    if (Date.now() - savedAt > 10_000) void save(current)
  })
}

/** The next direction or landmark ahead. */
export function nextCue({ hike, cues }: Pick<Session, 'hike' | 'cues'>) {
  return hike.joined ? cues.find((cue) => cue.s > (hike.s ?? 0) + 5) : undefined
}

function plan(hike: Hike, grid: Grid | undefined, guide: Guide) {
  const route = makeRoute(hike.path, hike.trip, hike.reverse)
  const forks = network && findForks(hike.path.points, network, hike.trailName)
  return { route, profile: makeProfile(route, grid), cues: makeCues(route, forks ?? [], guide.facilities ?? []), forksKnown: !!forks }
}

const lockName = 'trailcritters-hike'
/** Only one tab may record: two would overwrite each other's track. */
function claimTab() {
  if (!navigator.locks) return Promise.resolve(true)
  return new Promise<boolean>((resolve) => {
    navigator.locks.request(lockName, { ifAvailable: true }, (lock) => {
      resolve(!!lock)
      return lock ? new Promise<void>((release) => { releaseTab = release }) : undefined
    }).catch(() => resolve(true))
  })
}

/** The hike the last visit left unfinished, unless another tab is still recording it. */
export async function leftoverHike() {
  const locks = await navigator.locks?.query()
  return locks?.held?.some(({ name }) => name === lockName) ? undefined : unfinishedHike()
}
/** Saves a leftover hike as it stood when the app last heard from the phone. */
export async function closeLeftover(hike: Hike) {
  const last = hike.track[hike.track.length - 1]?.slice(-1)[0]
  const closed = structuredClone(hike)
  finish(closed, hike.pausedAt ?? last?.[2] ?? hike.startedAt)
  await saveHike(closed)
}

export type Trailside = { guide: Guide; grid?: Grid; areas: ReportArea[]; network?: Pack['network']; here?: Fix }
/** Starts recording a hike, or carries on with a saved one. False when another tab is recording. */
export async function record(hike: Hike, { guide, grid, areas, network: ways, here }: Trailside, sound = true, awake = true) {
  if (get(session) || !(await claimTab())) return false
  network = ways
  announced.clear()
  session.set({ hike, live: freshLive(), grid, guide, areas, unsaved: false, sound, awake, ...plan(hike, grid, guide) })
  // A browser already watching won't repeat a position to a second watcher until the phone moves.
  if (here && Date.now() - here.time < 30_000) receive({ ...here, time: Math.max(here.time, hike.startedAt) })
  stopWatch = watchPosition(receive, (problem) => update((current) => { current.problem = problem }))
  document.addEventListener('visibilitychange', onVisibility)
  void navigator.storage?.persist?.().catch(() => false)
  void keepAwake()
  update(undefined, true)
  return true
}
/** Adds a download that finished after the hike began: directions, terrain and report sections. */
export function addPack(pack: Pack, terrainId: string) {
  const current = get(session)
  if (!current || current.hike.trailId !== pack.id) return
  network = pack.network
  current.grid ??= pack.terrain[terrainId]
  if (!current.areas.length) current.areas = pack.areas
  update((shown) => Object.assign(shown, plan(shown.hike, shown.grid, shown.guide)))
}
/** Must run from a tap, or the browser keeps the alert sound muted. */
export function prepareSound() {
  try {
    audio ??= new AudioContext()
    void audio.resume()
  } catch {
    // Vibration and the on-screen warning still work.
  }
}

export function newHike(options: {
  trail: Guide['trail']; name: string; lines: Point[][]; path: HikePath; terrainId: string; trip: Trip; reverse: boolean; autoPause: boolean
}): Hike {
  const { trail, name, lines, path, terrainId, trip, reverse, autoPause } = options
  return {
    id: crypto.randomUUID(), trailId: trail.id, trailName: name, area: trail.area, release: trail.version,
    path, lines, terrainId, trip, reverse, autoPause, status: 'recording', startedAt: Date.now(), pausedMs: 0, track: [],
    distance: 0, movingMs: 0, expectedSeconds: 0, climb: { gain: 0, loss: 0 }, filled: 0, joined: false,
    waypoints: [], name, notes: '',
  }
}

export const pauseHike = () => update(({ hike }) => pause(hike, Date.now()), true)
export const resumeHike = () => update(({ hike }) => resume(hike, Date.now()), true)
export const setAutoPause = (on: boolean) => update(({ hike }) => { hike.autoPause = on }, true)
export const setSound = (on: boolean) => update((current) => { current.sound = on })
export function setAwake(on: boolean) {
  update((current) => { current.awake = on })
  if (on) void keepAwake()
  else {
    void wakeLock?.release()
    wakeLock = undefined
  }
}
/** Silences the off-trail warning until the hiker is back on the trail and strays again. */
export const muteOffRoute = () => update(({ live }) => { live.muted = true })
export const reverseHike = () => update((current) => {
  const { hike, live, grid, guide } = current
  hike.reverse = !hike.reverse
  Object.assign(current, plan(hike, grid, guide))
  // Out-and-back halves swap, so find the place again rather than mirroring the number.
  hike.s = live.fix && hike.joined ? matchRoute(current.route, live.fix.point, undefined, live.heading).s : undefined
}, true)

export function mark(kind: Waypoint['kind'], label: string, id: string = crypto.randomUUID()) {
  const fix = get(session)?.live.fix, point = isRough(fix) ? undefined : fix?.point
  if (!point) return false
  update(({ hike }) => { hike.waypoints = [...hike.waypoints, { id, kind, label, point, time: Date.now() }] }, true)
  return true
}
export async function addPhoto(file: Blob) {
  const current = get(session)
  if (!current?.live.fix || isRough(current.live.fix)) return false
  const id = crypto.randomUUID()
  await savePhoto({ id, hikeId: current.hike.id, type: file.type, image: await file.arrayBuffer() })
  return mark('photo', 'Photo', id)
}

function end() {
  stopWatch?.()
  stopWatch = undefined
  document.removeEventListener('visibilitychange', onVisibility)
  void wakeLock?.release()
  wakeLock = undefined
  network = undefined
  releaseTab?.()
  releaseTab = undefined
  session.set(undefined)
}
/** Ends and saves the hike. It stays on screen if saving fails, so nothing is lost. */
export async function finishHike(): Promise<Hike | undefined> {
  const current = get(session)
  if (!current) return undefined
  const finished = structuredClone(current.hike)
  finish(finished, Date.now())
  try {
    await saveHike(finished)
  } catch {
    update((shown) => { shown.unsaved = true })
    return undefined
  }
  end()
  return finished
}
export async function discardHike() {
  const current = get(session)
  if (!current) return
  end()
  await deleteHike(current.hike.id).catch(() => {})
}
