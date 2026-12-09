// The sea monster overlay's background runtime (Plotter Extensions image
// overlay). Every 30 to 90 seconds, while a pirate chart is shown, a sea
// serpent, a kraken, a whale or a shark surfaces in its open water, swims a
// short curved path and sinks again. The host asks for frames with overlay.request; between
// surfacings the runtime answers with an empty image, and during one it sends
// live frames at the interval the host grants.
import { connectExtension, type ExtensionClient, type OverlayRequestEvent, type OverlayStateEvent } from 'signalk-plotterext-bus/extension'
import { chartSetOf, pirateCharts } from '../../src/shared/pirate-mode'
import {
  MONSTER,
  cssToLonLat,
  formatPoints,
  lonLatToCss,
  monsterFiles,
  nextDelayMs,
  phaseAt,
  paceMarginMs,
  pickKind,
  pickLook,
  randomPath,
  samplePath,
  waterQuery,
  type MonsterKind,
  type MonsterLook,
  type Path
} from '../../src/shared/sea-monster'
import type { ChartSet } from '../../src/shared/types'
import { checkWater, getSettings, listChartSets } from './api'
import { drawMonster, loadMonsterImages, type MonsterImages } from './monster-art'

const OVERLAY = 'sea-monster'

interface Surfacing {
  kind: MonsterKind
  look: MonsterLook
  /** Lon/lat, so it stays put on the map while the view moves. */
  path: Path
  start: number
}

let images: MonsterImages = new Map()
let request: OverlayRequestEvent | undefined
let shown = true
let liveMs: number = MONSTER.liveIntervalMs
let surfacing: Surfacing | undefined
let canvas: OffscreenCanvas | undefined
let sending: Promise<void> = Promise.resolve()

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
    drawMonster(ctx, images, surfacing.kind, surfacing.look, css, phaseAt((now - surfacing.start) / MONSTER.durationMs), now)
  }
  return canvas.transferToImageBitmap()
}

type Sent = 'accepted' | 'throttled' | 'refused' | 'skipped'

/**
 * Send a frame, one at a time: the answer to `answering`, or a live frame for
 * the latest request. Says whether the host took it.
 */
function send(client: ExtensionClient, answering?: OverlayRequestEvent): Promise<Sent> {
  const result = sending.then(async (): Promise<Sent> => {
    const req = answering ?? request
    if (!req || !shown) return 'skipped'
    const image = frame(req)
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
async function shownChart(client: ExtensionClient, req: OverlayRequestEvent): Promise<ChartSet | undefined> {
  const [list, sets] = await Promise.all([client.chart.list(), listChartSets()])
  const [w, s, e, n] = req.bounds
  for (const entry of pirateCharts(list, sets)) {
    if (!entry.visible) continue
    const cs = chartSetOf(entry, sets)
    if (!cs) continue
    const [west, south, east, north] = cs.bounds
    if (west < e && east > w && south < n && north > s) return cs
  }
  return undefined
}

/**
 * Plan a surfacing: a few random paths in the visible part of the view, one
 * water check for all their points, and the first path that is open sea all
 * along. Undefined when there is nowhere to surface.
 */
async function plan(client: ExtensionClient, req: OverlayRequestEvent): Promise<Surfacing | undefined> {
  // Read each turn, so switching it on the Configuration page needs no reload.
  if (!(await getSettings()).seaMonster) return undefined
  const cs = await shownChart(client, req)
  if (!cs) return undefined
  const q = waterQuery(req.zoom, cs.minzoom, cs.maxzoom)
  if (!q) return undefined
  // On a rotated map the image is the north-up box around the screen, so keep
  // to its middle, which is on screen whatever the angle.
  const w = req.width / req.pixelRatio, h = req.height / req.pixelRatio
  const k = Math.abs(Math.cos(req.rotation)) + Math.abs(Math.sin(req.rotation))
  const vw = w / k, vh = h / k, ox = (w - vw) / 2, oy = (h - vh) / 2
  const box = { extent: req.extent, resolution: req.resolution, pixelRatio: req.pixelRatio }
  const paths: Path[] = []
  for (let i = 0; i < MONSTER.candidates; i++) {
    const p = randomPath(Math.random, vw, vh)
    if (p) paths.push(p.map(([x, y]) => cssToLonLat(box, [x + ox, y + oy])) as Path)
  }
  if (!paths.length) return undefined
  // Sample in lon/lat: near enough at these distances.
  const pts = paths.flatMap((p) => samplePath(p))
  const { open } = await checkWater(cs.id, q.z, q.r, formatPoints(pts))
  const n = MONSTER.samples
  const i = paths.findIndex((_, j) => open.slice(j * n, (j + 1) * n).every(Boolean))
  if (i < 0) return undefined
  const kind = pickKind(Math.random)
  return { kind, look: pickLook(Math.random, kind), path: paths[i], start: performance.now() }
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
  while (surfacing && shown && performance.now() - surfacing.start < MONSTER.durationMs) {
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

function schedule(client: ExtensionClient): void {
  setTimeout(() => {
    void (async () => {
      const req = request
      if (req && shown && !surfacing && images.size) {
        try {
          surfacing = await plan(client, req)
          if (surfacing) await animate(client)
        } catch (e) {
          surfacing = undefined
          console.warn('sea-monster: could not surface', e)
        }
      }
      schedule(client)
    })()
  }, nextDelayMs(Math.random))
}

async function main(): Promise<void> {
  const client = await connectExtension()
  if (!client.hasCapability('overlays.image')) return
  // Without its pictures there is no monster; the overlay still answers the
  // host with empty frames.
  images = await loadMonsterImages(monsterFiles()).catch((e) => {
    console.warn('sea-monster: pictures not loaded', e)
    return new Map()
  })
  await client.subscribe(['overlay.request'], (_name, params) => {
    const req = params as OverlayRequestEvent
    if (req.overlayId !== OVERLAY) return
    request = req
    if (req.liveInterval) liveMs = Math.max(req.liveInterval, MONSTER.liveIntervalMs)
    void send(client, req)
  })
  await client.subscribe(['overlay.state'], (_name, params) => {
    const st = params as OverlayStateEvent
    if (st.overlayId !== OVERLAY) return
    shown = st.visible && !st.suspended
    if (st.liveInterval) liveMs = Math.max(st.liveInterval, MONSTER.liveIntervalMs)
    if (!shown) {
      // Hidden or suspended: stop, and give back the canvas memory.
      surfacing = undefined
      canvas = undefined
    }
  })
  schedule(client)
}

void main().catch((e) => console.warn('sea-monster: not started', e))
