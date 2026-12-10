// The sea monster overlay's drawing, run by the plugin's overlay runtime
// (web/src/overlays.ts, a Plotter Extensions background runtime). Every 30 to 90 seconds, while a pirate chart is shown, a sea
// serpent, a kraken, a whale or a shark surfaces in its open water, swims a
// short curved path and sinks again. The host asks for frames with
// overlay.request; between surfacings the runtime answers with an empty image,
// and during one it sends live frames at the interval the host grants.
//
// While it is not wanted (Pirate Mode off, or the setting off) the overlay is
// hidden: the host asks for no frames, and it takes neither one of the host's
// active-overlay slots nor its one animated slot; this module is not even
// loaded until it is first wanted, and its surfacing timer runs only while it
// is. A look's pictures load the first time it surfaces.
//
// The image is north-up and the host turns it with the map. The path is picked
// on screen, so it stays on screen at any rotation, and the monster is drawn
// turned back by the rotation, so it swims upright. Where the view settles
// (`map.view`) says where the screen is now and, on a host that reports it,
// how far the map has turned since the request: a pan inside the host's margin
// or a head-up turn under its threshold brings no new request.
import type { ExtensionClient, MapViewEvent, OverlayRequestEvent } from 'signalk-plotterext-bus/extension'
import { clearAspect, screenSize } from '../../src/shared/compass'
import { chartSetOf } from '../../src/shared/pirate-mode'
import {
  LivePacer,
  MONSTER,
  boundsOverlap,
  cssToLonLat,
  facingOf,
  facingNow,
  formatPoints,
  lonLatToCss,
  lonLatToMerc,
  lookPoses,
  nextDelayMs,
  phaseAt,
  pickKind,
  pickLook,
  randomPath,
  samplePath,
  screenToImage,
  viewShiftPx,
  waterQuery,
  waterTiles,
  WATER_MAX_TILES,
  type MonsterKind,
  type MonsterLook,
  type Path,
  type Pt,
  type Sent,
  type ViewAt,
  type Wait
} from '../../src/shared/sea-monster'
import type { ChartSet } from '../../src/shared/types'
import { checkWater } from './api'
import { drawMonster, loadMonsterImages } from './monster-art'
import type { OverlayRuntime, RuntimeContext } from './overlay-switch'

const OVERLAY = 'sea-monster'

interface Surfacing {
  kind: MonsterKind
  look: MonsterLook
  /** Lon/lat, so it stays put on the map while the view moves. */
  path: Path
  /** Which way it faces on screen; turns only when a head-up turn turns its path around. */
  facing: 1 | -1
  start: number
}

/** The pictures loaded so far, by file name. */
const images = new Map<string, ImageBitmap>()
let request: OverlayRequestEvent | undefined
/** The view's centre now (EPSG:3857), when it moved since `request`. */
let center: Pt | undefined
/** The map's rotation now, when the host reported it since `request`. */
let rotation: number | undefined
/** The last frame of a surfacing was not taken: the next chance sends an empty one. */
let needsClear = false
/** The host shows the overlay (visible and not suspended). */
let shown = false
/** Whether the monster is wanted, and the page's pirate-chart reader. */
let context: RuntimeContext | undefined
let liveMs: number = MONSTER.liveIntervalMs
/** Screen width / height, from the last request that showed it clearly. */
let aspect = 16 / 10
let surfacing: Surfacing | undefined
let canvas: OffscreenCanvas | undefined
let sending: Promise<void> = Promise.resolve()

const active = (): boolean => shown && context?.wanted() === true

/** The map's rotation now: as `map.view` last reported it, else as the request had it. */
const turnedBy = (req: OverlayRequestEvent): number => rotation ?? req.rotation

/** The current frame: the surfacing at this moment, or nothing (`empty`). */
function frame(req: OverlayRequestEvent): { image: ImageBitmap; empty: boolean } {
  if (!canvas) canvas = new OffscreenCanvas(req.width, req.height)
  if (canvas.width !== req.width || canvas.height !== req.height) {
    canvas.width = req.width
    canvas.height = req.height
  }
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, req.width, req.height)
  if (surfacing) {
    const now = performance.now()
    const box = { extent: req.extent, resolution: req.resolution, pixelRatio: req.pixelRatio }
    const css = surfacing.path.map((p) => lonLatToCss(box, p)) as Path
    // A head-up turn mid-surfacing can turn the path around on screen.
    const turned = turnedBy(req)
    surfacing.facing = facingNow(surfacing.facing, css, turned)
    ctx.setTransform(req.pixelRatio, 0, 0, req.pixelRatio, 0, 0)
    drawMonster(ctx, images, surfacing.kind, surfacing.look, css, phaseAt((now - surfacing.start) / MONSTER.durationMs), now, {
      facing: surfacing.facing,
      rotation: turned
    })
  }
  return { image: canvas.transferToImageBitmap(), empty: !surfacing }
}

/**
 * Send a frame, one at a time: the answer to `answering` (only while wanted;
 * otherwise the request goes unanswered), or a live frame for the latest
 * request. Says whether the host took it.
 */
function send(client: ExtensionClient, answering?: OverlayRequestEvent): Promise<Sent> {
  return sendFrame(client, answering).then((r) => r.sent)
}

/** `send`, also saying whether the frame was empty when it was drawn. */
function sendFrame(client: ExtensionClient, answering?: OverlayRequestEvent): Promise<{ sent: Sent; empty: boolean }> {
  const result = sending.then(async (): Promise<{ sent: Sent; empty: boolean }> => {
    const req = answering ?? request
    if (!req || !shown || (answering && !context?.wanted())) return { sent: 'skipped', empty: false }
    let drawn: { image: ImageBitmap; empty: boolean }
    try {
      drawn = frame(req)
    } catch (e) {
      // Never leave the queue failed: the next frame must still go.
      console.warn('sea-monster: frame not drawn', e)
      return { sent: 'refused', empty: false }
    }
    const { image, empty } = drawn
    try {
      const r = await client.overlays.frame({ overlayId: OVERLAY, requestId: answering?.requestId, extent: req.extent, image })
      return { sent: r.accepted ? 'accepted' : r.reason === 'overlays.throttled' ? 'throttled' : 'refused', empty }
    } catch (e) {
      image.close()
      console.warn('sea-monster: frame not taken', e)
      return { sent: 'refused', empty }
    }
  })
  sending = result.then(() => undefined)
  return result
}

/** The topmost shown pirate chart that overlaps the view. */
async function shownChart(req: OverlayRequestEvent): Promise<ChartSet | undefined> {
  if (!context) return undefined
  // Fresh: a set that finished re-rendering, or was edited to new bounds, keeps its id.
  const { charts, sets } = await context.pirate({ fresh: true })
  // Only sets the water check answers for: a name is not unique, and a set re-rendering keeps hasChart.
  const ready = sets.filter((s) => s.hasChart && s.state === 'ready')
  for (const entry of charts) {
    if (!entry.visible) continue
    const cs = chartSetOf(entry, ready)
    if (cs && boundsOverlap(cs.bounds, req.bounds)) return cs
  }
  return undefined
}

/** Load the pictures of a look that are not loaded yet; false if they cannot be had (tried again next time). */
async function haveLook(look: MonsterLook): Promise<boolean> {
  const missing = [...new Set(lookPoses(look).map((p) => p.file))].filter((f) => !images.has(f))
  if (!missing.length) return true
  try {
    for (const [file, img] of await loadMonsterImages(missing)) images.set(file, img)
    return true
  } catch (e) {
    console.warn('sea-monster: pictures not loaded', e)
    return false
  }
}

/** Where `req`'s view is now: as `map.view` last reported it, else as the request had it. */
const viewOf = (req: OverlayRequestEvent): ViewAt => ({
  center: center ?? [(req.extent[0] + req.extent[2]) / 2, (req.extent[1] + req.extent[3]) / 2],
  rotation: turnedBy(req)
})

/**
 * Plan a surfacing for the view as it is now. Planning waits on the server
 * (the chart sets, the water check) and on pictures; if the view moves away
 * meanwhile (a new request, or a shift of `MONSTER.planShiftPx`), the paths
 * were picked for a screen that is no longer there, so it plans once more for
 * the new view, and otherwise skips this turn. A smaller shift keeps the
 * plan: following the vessel moves the view every second or so, and a server
 * slower than that would never get a monster.
 */
async function plan(): Promise<Surfacing | undefined> {
  for (let tries = 0; tries < 2; tries++) {
    const req = request
    if (!req) return undefined
    const cs = await shownChart(req)
    // The chart was picked for the old view.
    if (request !== req) continue
    // As it is after that wait: the paths are picked from here on.
    const view = viewOf(req)
    const screen = screenSize(req, aspect)
    const planned = await planFor(req, view, cs)
    const css = req.resolution * req.pixelRatio
    if (request === req && viewShiftPx(view, viewOf(req), screen, css) < MONSTER.planShiftPx) return planned
  }
  return undefined
}

/**
 * Plan a surfacing: a few random paths on screen, one water check for all
 * their points, and the first path that is open sea all along. Undefined
 * when there is nowhere to surface.
 */
async function planFor(req: OverlayRequestEvent, at: ViewAt, cs: ChartSet | undefined): Promise<Surfacing | undefined> {
  if (!cs) return undefined
  const q = waterQuery(req.zoom, cs.minzoom, cs.maxzoom)
  if (!q) return undefined
  // The image is padded beyond the screen and, on a rotated map, is the
  // north-up box around it: pick the path on the screen itself, then turn it
  // into the image.
  const screen = screenSize(req, aspect)
  if (clearAspect(req.rotation)) aspect = screen.w / screen.h
  const box = { extent: req.extent, resolution: req.resolution, pixelRatio: req.pixelRatio }
  // The screen as it is now: moved and turned since the request, maybe.
  const view = { ...box, rotation: at.rotation }
  const onScreen: Path[] = []
  const paths: Path[] = []
  for (let i = 0; i < MONSTER.candidates; i++) {
    const p = randomPath(Math.random, screen.w, screen.h)
    if (!p) continue
    onScreen.push(p)
    paths.push(p.map((pt) => cssToLonLat(box, screenToImage(view, screen, pt, at.center))) as Path)
  }
  // Sample in lon/lat: near enough at these distances. The server reads at
  // most WATER_MAX_TILES tiles per check: drop candidates until it fits.
  let pts = paths.flatMap((p) => samplePath(p))
  while (paths.length && waterTiles(q.z, pts, q.r).size > WATER_MAX_TILES) {
    paths.pop()
    onScreen.pop()
    pts = paths.flatMap((p) => samplePath(p))
  }
  if (!paths.length) return undefined
  const { open } = await checkWater(cs.id, q.z, q.r, formatPoints(pts))
  const n = MONSTER.samples
  const i = paths.findIndex((_, j) => open.slice(j * n, (j + 1) * n).every(Boolean))
  if (i < 0) return undefined
  const kind = pickKind(Math.random)
  const look = pickLook(Math.random, kind)
  if (!(await haveLook(look))) return undefined
  return { kind, look, path: paths[i], facing: facingOf(onScreen[i]), start: performance.now() }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/** Waiting for the view to settle: woken by `map.view` or a new request. */
let waking: (() => void)[] = []

/** Resolves when the view settles (or after `MONSTER.settleMaxMs`, should no word come). */
function settled(): Promise<void> {
  return new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      waking = waking.filter((f) => f !== done)
      resolve()
    }
    const timer = setTimeout(done, MONSTER.settleMaxMs)
    waking.push(done)
  })
}

function wake(): void {
  for (const f of [...waking]) f()
}

async function pause(wait: Wait): Promise<void> {
  if (wait === 'settle') await settled()
  else if (wait > 0) await sleep(wait)
}

/**
 * Play a surfacing as live frames, paced by `LivePacer`: at the interval the
 * host granted after the last frame it took, one quick retry after a
 * refusal, and while the view moves (refusal after refusal) a wait until it
 * settles rather than a stream of thrown-away frames.
 */
async function animate(client: ExtensionClient): Promise<void> {
  const stats = { accepted: 0, throttled: 0, refused: 0, settles: 0 }
  const pacer = new LivePacer(() => liveMs)
  const begun = performance.now()
  let wait: Wait = 0
  for (;;) {
    await pause(wait)
    if (!surfacing || !active() || performance.now() - surfacing.start >= MONSTER.durationMs) break
    const sent = await send(client)
    if (sent !== 'skipped') stats[sent]++
    wait = pacer.next(sent, performance.now())
    if (wait === 'settle') stats.settles++
  }
  const secs = (performance.now() - begun) / 1000
  console.debug(
    `sea-monster: ${stats.accepted} frames in ${secs.toFixed(1)} s (${(stats.accepted / secs).toFixed(1)} fps; ` +
      `granted every ${liveMs} ms; ${stats.throttled} throttled, ${stats.refused} refused, ${stats.settles} waits for the view)`
  )
  surfacing = undefined
  // Leave the water empty. This frame too waits its turn, and is tried again
  // (paced the same way, so a short glide is waited out) until the host takes
  // it, or the last frame would stay up until the next request.
  needsClear = true
  for (let tries = 0; tries < MONSTER.clearTries && shown && needsClear; tries++) {
    await pause(wait)
    wait = pacer.next(await clear(client), performance.now())
  }
  // Still not taken (the map held or dragged for longer): `map.view` tries
  // again once the view settles, and any request's answer is empty anyway.
}

/** Send the empty frame a surfacing ends with, if it is still owed. */
async function clear(client: ExtensionClient): Promise<Sent> {
  if (!needsClear || surfacing) return 'skipped'
  const { sent, empty } = await sendFrame(client)
  // Settled by a frame drawn empty (a new surfacing may have begun meanwhile), or when there is nothing to send to.
  if ((sent === 'accepted' && empty) || sent === 'skipped') needsClear = false
  return sent
}

/** The next surfacing's timer; runs only while the monster is wanted. */
let timer: ReturnType<typeof setTimeout> | undefined
/** Counts each switch on or off: a surfacing planned before one is dropped. */
let generation = 0

function schedule(client: ExtensionClient): void {
  clearTimeout(timer)
  timer = setTimeout(() => {
    void (async () => {
      const req = request
      const gen = generation
      if (req && active() && !surfacing) {
        try {
          const planned = await plan()
          // Switched off (and maybe on again) while planning: that switch owns the monster now.
          if (gen !== generation) return
          surfacing = planned
          if (surfacing && active()) await animate(client)
        } catch (e) {
          console.warn('sea-monster: could not surface', e)
        } finally {
          if (gen === generation) surfacing = undefined
        }
      }
      if (gen === generation && context?.wanted()) schedule(client)
    })()
  }, nextDelayMs(Math.random))
}

export function createMonster(client: ExtensionClient, rt: RuntimeContext): OverlayRuntime {
  context = rt
  return {
    changed: async (wanted) => {
      generation++
      if (wanted) {
        schedule(client)
        return
      }
      // Stop: no timer, no surfacing, and the water left empty should the
      // host not hide the overlay.
      clearTimeout(timer)
      timer = undefined
      surfacing = undefined
      wake()
      await send(client)
    },
    onRequest: (req) => {
      request = req
      center = undefined
      rotation = undefined
      // The host asks only while it shows the overlay.
      shown = true
      wake()
      if (req.liveInterval) liveMs = Math.max(req.liveInterval, MONSTER.liveIntervalMs)
      void sendFrame(client, req).then(({ sent, empty }) => {
        // An answer drawn empty (no surfacing on) is the empty frame.
        if (sent === 'accepted' && empty) needsClear = false
      })
    },
    onState: (st) => {
      shown = st.visible && !st.suspended
      if (st.liveInterval) liveMs = Math.max(st.liveInterval, MONSTER.liveIntervalMs)
      if (!shown) {
        // Hidden or suspended: stop, and give back the canvas memory.
        surfacing = undefined
        canvas = undefined
        wake()
      }
    },
    // The view settled: live frames are taken again.
    onView: (view: MapViewEvent) => {
      center = lonLatToMerc(view.center)
      rotation = view.rotation
      wake()
      if (needsClear && active()) void clear(client)
    }
  }
}
