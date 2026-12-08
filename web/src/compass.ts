// The pirate compass overlay's background runtime (Plotter Extensions image
// overlay). While Pirate Mode is on, every frame the host asks for carries a
// compass rose at the screen's bottom-left corner, drawn north-up; the host
// turns the image with the map, so in head-up the rose turns with the chart.
// The pirate above it is drawn turned back by the map's rotation, so it stays
// upright on screen.
// Otherwise frames are empty. A change of Pirate Mode or of the setting is
// sent as a live frame for the latest request.
import { connectExtension, type ExtensionClient, type OverlayRequestEvent, type OverlayStateEvent } from 'signalk-plotterext-bus/extension'
import { clearAspect, COMPASS, piratePosition, ROSE_ART, rosePosition, screenSize } from '../../src/shared/compass'
import { isPirateModeOn, pirateCharts } from '../../src/shared/pirate-mode'
import { getSettings, listChartSets } from './api'
import { drawPirate, drawRose, loadCompassArt, type CompassArt } from './compass-art'

const OVERLAY = 'pirate-compass'

let art: CompassArt | undefined
let request: OverlayRequestEvent | undefined
let shown = true
let wanted = false
/** Screen width / height, from the last request that showed it clearly. */
let aspect = 16 / 10
let canvas: OffscreenCanvas | undefined
/** The rose, drawn once per pixel ratio. */
let sprite: { ratio: number; image: OffscreenCanvas } | undefined
let sending: Promise<unknown> = Promise.resolve()

/** Half the sprite's side, in CSS px: the picture and its shadow. */
const HALF = Math.ceil((COMPASS.radius * ROSE_ART.size) / ROSE_ART.ringPx / 2 + COMPASS.radius * 0.25)

function rose(art: CompassArt, ratio: number): OffscreenCanvas {
  if (sprite?.ratio === ratio) return sprite.image
  const side = Math.ceil(2 * HALF * ratio)
  const image = new OffscreenCanvas(side, side)
  const ctx = image.getContext('2d')!
  ctx.setTransform(ratio, 0, 0, ratio, HALF * ratio, HALF * ratio)
  drawRose(ctx, art, COMPASS.radius)
  sprite = { ratio, image }
  return image
}

function frame(req: OverlayRequestEvent): ImageBitmap {
  if (!canvas) canvas = new OffscreenCanvas(req.width, req.height)
  if (canvas.width !== req.width || canvas.height !== req.height) {
    canvas.width = req.width
    canvas.height = req.height
  }
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, req.width, req.height)
  if (wanted && art) {
    const screen = screenSize(req, aspect)
    if (clearAspect(req.rotation)) aspect = screen.w / screen.h
    const [x, y] = rosePosition(req, screen)
    const r = req.pixelRatio
    ctx.drawImage(rose(art, r), Math.round((x - HALF) * r), Math.round((y - HALF) * r))
    const p = piratePosition(req, [x, y])
    ctx.setTransform(r, 0, 0, r, p.x * r, p.y * r)
    ctx.rotate(p.angle)
    drawPirate(ctx, art, COMPASS.radius)
  }
  return canvas.transferToImageBitmap()
}

/** Send a frame, one at a time: the answer to `answering`, or a live frame for the latest request. */
function send(client: ExtensionClient, answering?: OverlayRequestEvent): void {
  sending = sending.then(async () => {
    const req = answering ?? request
    if (!req || !shown) return
    const image = frame(req)
    try {
      const r = await client.overlays.frame({ overlayId: OVERLAY, requestId: answering?.requestId, extent: req.extent, image })
      if (!r.accepted && !answering) console.info(`compass: live frame not taken (${r.reason ?? 'refused'}); the next view change shows it`)
    } catch (e) {
      image.close()
      console.warn('compass: frame not taken', e)
    }
  })
}

/** Should the rose show: the setting is on and Pirate Mode is on. */
async function shouldShow(client: ExtensionClient): Promise<boolean> {
  if (!(await getSettings()).pirateCompass) return false
  const [list, sets] = await Promise.all([client.chart.list(), listChartSets()])
  return isPirateModeOn(pirateCharts(list, sets))
}

let checking = false
async function recheck(client: ExtensionClient): Promise<void> {
  if (checking) return
  checking = true
  try {
    const next = await shouldShow(client)
    if (next !== wanted) {
      wanted = next
      send(client)
    }
  } catch (e) {
    console.warn('compass: could not check Pirate Mode', e)
  } finally {
    checking = false
  }
}

async function main(): Promise<void> {
  const client = await connectExtension()
  if (!client.hasCapability('overlays.image')) return
  // Without its picture there is no rose; the overlay still answers with empty frames.
  art = await loadCompassArt().catch((e) => {
    console.warn('compass: pictures not loaded', e)
    return undefined
  })
  await recheck(client)
  await client.subscribe(['overlay.request'], (_name, params) => {
    const req = params as OverlayRequestEvent
    if (req.overlayId !== OVERLAY) return
    request = req
    send(client, req)
  })
  await client.subscribe(['overlay.state'], (_name, params) => {
    const st = params as OverlayStateEvent
    if (st.overlayId !== OVERLAY) return
    shown = st.visible && !st.suspended
    if (!shown) canvas = undefined
  })
  // Pirate Mode is a chart's visibility; the setting is read on a timer, so
  // switching it on the Configuration page needs no reload.
  await client.subscribe(['chart.visibility', 'chart.order'], () => void recheck(client))
  setInterval(() => void recheck(client), COMPASS.recheckMs)
}

void main().catch((e) => console.warn('compass: not started', e))
