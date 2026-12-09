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
// turned back by the rotation, so it swims upright.
import type { ExtensionClient, OverlayRequestEvent } from 'signalk-plotterext-bus/extension'
import { clearAspect, screenSize } from '../../src/shared/compass'
import { chartSetOf } from '../../src/shared/pirate-mode'
import {
  MONSTER,
  cssToLonLat,
  facingOf,
  formatPoints,
  lonLatToCss,
  lookPoses,
  nextDelayMs,
  phaseAt,
  paceMarginMs,
  pickKind,
  pickLook,
  randomPath,
  samplePath,
  screenToImage,
  waterQuery,
  type MonsterKind,
  type MonsterLook,
  type Path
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
  /** Which way it faces on screen, for the whole surfacing. */
  facing: 1 | -1
  start: number
}

/** The pictures loaded so far, by file name. */
const images = new Map<string, ImageBitmap>()
let request: OverlayRequestEvent | undefined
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

/** The current frame: the surfacing at this moment, or nothing. */
function frame(req: OverlayRequestEvent): ImageBitmap {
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
    ctx.setTransform(req.pixelRatio, 0, 0, req.pixelRatio, 0, 0)
    drawMonster(ctx, images, surfacing.kind, surfacing.look, css, phaseAt((now - surfacing.start) / MONSTER.durationMs), now, {
      facing: surfacing.facing,
      rotation: req.rotation
    })
  }
  return canvas.transferToImageBitmap()
}

type Sent = 'accepted' | 'throttled' | 'refused' | 'skipped'

/**
 * Send a frame, one at a time: the answer to `answering` (only while wanted;
 * otherwise the request goes unanswered), or a live frame for the latest
 * request. Says whether the host took it.
 */
function send(client: ExtensionClient, answering?: OverlayRequestEvent): Promise<Sent> {
  const result = sending.then(async (): Promise<Sent> => {
    const req = answering ?? request
    if (!req || !shown || (answering && !context?.wanted())) return 'skipped'
    let image: ImageBitmap
    try {
      image = frame(req)
    } catch (e) {
      // Never leave the queue failed: the next frame must still go.
      console.warn('sea-monster: frame not drawn', e)
      return 'refused'
    }
    try {
      const r = await client.overlays.frame({ overlayId: OVERLAY, requestId: answering?.requestId, extent: req.extent, image })
      return r.accepted ? 'accepted' : r.reason === 'overlays.throttled' ? 'throttled' : 'refused'
    } catch (e) {
      image.close()
      console.warn('sea-monster: frame not taken', e)
      return 'refused'
    }
  })
  sending = result.then(() => undefined)
  return result
}

/** The topmost shown pirate chart that overlaps the view. */
async function shownChart(req: OverlayRequestEvent): Promise<ChartSet | undefined> {
  if (!context) return undefined
  const { charts, sets } = await context.pirate()
  const [w, s, e, n] = req.bounds
  for (const entry of charts) {
    if (!entry.visible) continue
    const cs = chartSetOf(entry, sets)
    if (!cs) continue
    const [west, south, east, north] = cs.bounds
    if (west < e && east > w && south < n && north > s) return cs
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

/**
 * Plan a surfacing: a few random paths on screen, one water check for all
 * their points, and the first path that is open sea all along. Undefined
 * when there is nowhere to surface.
 */
async function plan(req: OverlayRequestEvent): Promise<Surfacing | undefined> {
  const cs = await shownChart(req)
  if (!cs) return undefined
  const q = waterQuery(req.zoom, cs.minzoom, cs.maxzoom)
  if (!q) return undefined
  // The image is padded beyond the screen and, on a rotated map, is the
  // north-up box around it: pick the path on the screen itself, then turn it
  // into the image.
  const screen = screenSize(req, aspect)
  if (clearAspect(req.rotation)) aspect = screen.w / screen.h
  const box = { extent: req.extent, resolution: req.resolution, pixelRatio: req.pixelRatio }
  const onScreen: Path[] = []
  const paths: Path[] = []
  for (let i = 0; i < MONSTER.candidates; i++) {
    const p = randomPath(Math.random, screen.w, screen.h)
    if (!p) continue
    onScreen.push(p)
    paths.push(p.map((pt) => cssToLonLat(box, screenToImage(req, screen, pt))) as Path)
  }
  if (!paths.length) return undefined
  // Sample in lon/lat: near enough at these distances.
  const pts = paths.flatMap((p) => samplePath(p))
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

/**
 * Play a surfacing as live frames. The host refuses a frame that comes even a
 * little sooner than the interval it granted after the last one it took, so
 * pace from the last accepted frame with a small margin, and retry a refused
 * frame soon rather than lose a whole interval: dropped frames read as
 * stutter.
 */
async function animate(client: ExtensionClient): Promise<void> {
  const stats = { accepted: 0, throttled: 0, refused: 0 }
  let last = -Infinity
  const begun = performance.now()
  while (surfacing && active() && performance.now() - surfacing.start < MONSTER.durationMs) {
    const wait = last + liveMs + paceMarginMs(liveMs) - performance.now()
    if (wait > 0) await sleep(wait)
    const sent = await send(client)
    if (sent === 'accepted') {
      stats.accepted++
      last = performance.now()
    } else if (sent === 'throttled') {
      stats.throttled++
      await sleep(MONSTER.retryMs)
    } else if (sent === 'refused') {
      stats.refused++
      await sleep(liveMs)
    } else {
      await sleep(liveMs)
    }
  }
  const secs = (performance.now() - begun) / 1000
  console.info(
    `sea-monster: ${stats.accepted} frames in ${secs.toFixed(1)} s (${(stats.accepted / secs).toFixed(1)} fps; ` +
      `granted every ${liveMs} ms; ${stats.throttled} throttled, ${stats.refused} refused)`
  )
  surfacing = undefined
  // Leave the water empty. This frame too must wait its turn, and is retried
  // until the host takes it, or the last frame (with its ring) would stay up
  // until the next surfacing.
  for (let tries = 0; tries < 20 && shown; tries++) {
    const wait = last + liveMs + paceMarginMs(liveMs) - performance.now()
    if (wait > 0) await sleep(wait)
    const sent = await send(client)
    if (sent === 'accepted' || sent === 'skipped') break
    await sleep(sent === 'throttled' ? MONSTER.retryMs : liveMs)
  }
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
          const planned = await plan(req)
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
      await send(client)
    },
    onRequest: (req) => {
      request = req
      // The host asks only while it shows the overlay.
      shown = true
      if (req.liveInterval) liveMs = Math.max(req.liveInterval, MONSTER.liveIntervalMs)
      void send(client, req)
    },
    onState: (st) => {
      shown = st.visible && !st.suspended
      if (st.liveInterval) liveMs = Math.max(st.liveInterval, MONSTER.liveIntervalMs)
      if (!shown) {
        // Hidden or suspended: stop, and give back the canvas memory.
        surfacing = undefined
        canvas = undefined
      }
    }
  }
}
