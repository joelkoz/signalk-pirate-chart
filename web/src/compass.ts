// The pirate compass overlay's background runtime (Plotter Extensions image
// overlay). While Pirate Mode is on (and the setting allows it), the runtime
// shows its overlay and every frame the host asks for carries a compass rose at
// the screen's bottom-left corner, drawn north-up; the host turns the image
// with the map, so in head-up the rose turns with the chart. The pirate above
// it is drawn turned back by the map's rotation, so it stays upright on screen.
//
// While it is not wanted the overlay is hidden: the host asks for no frames and
// it takes none of the host's active-overlay slots. The pictures load the first
// time it is wanted.
//
// A pan inside the host's margin (the map following the vessel) gets no new
// request: the host moves the last image with the chart. The `map.view` event
// says where the view settled, so a live frame puts the rose back in its corner.
import {
  connectExtension,
  type ExtensionClient,
  type MapViewEvent,
  type OverlayRequestEvent,
  type OverlayStateEvent
} from 'signalk-plotterext-bus/extension'
import { clearAspect, COMPASS, mercator, piratePosition, ROSE_ART, rosePosition, screenSize } from '../../src/shared/compass'
import { getSettings } from './api'
import { drawPirate, drawRose, loadCompassArt, type CompassArt } from './compass-art'
import { overlaySwitch, pirateChartReader, watchPirateMode, type OverlaySwitch } from './overlay-switch'

const OVERLAY = 'pirate-compass'
/** How long to wait before trying a live frame the host throttled once more. */
const RETRY_MS = 250

let art: CompassArt | undefined
let request: OverlayRequestEvent | undefined
/** The view's centre now (EPSG:3857), when it moved since `request`. */
let center: [number, number] | undefined
/** The host shows the overlay (visible and not suspended). */
let shown = false
/** Shows the overlay while the rose is wanted. */
let sw: OverlaySwitch | undefined
/** The host reports where the view settles (`map.view`); without it the rose sits in by the pan margin. */
let followsView = false
/** Screen width / height, from the last request that showed it clearly. */
let aspect = 16 / 10
/** Where the rose was last drawn, in image CSS px, and for which request. */
let drawn: { req: OverlayRequestEvent; at: [number, number] } | undefined
let canvas: OffscreenCanvas | undefined
/** The rose, drawn once per pixel ratio. */
let sprite: { ratio: number; image: OffscreenCanvas } | undefined
let sending: Promise<unknown> = Promise.resolve()
let retry: ReturnType<typeof setTimeout> | undefined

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

/** Where the rose goes in `req`'s image, for the view as it is now. */
function place(req: OverlayRequestEvent): [number, number] {
  const screen = screenSize(req, aspect)
  if (clearAspect(req.rotation)) aspect = screen.w / screen.h
  return rosePosition(req, screen, COMPASS.radius, { center, panMargin: !followsView })
}

/** The frame for `req`: the rose and pirate while wanted, otherwise empty. */
function frame(req: OverlayRequestEvent): ImageBitmap {
  if (!canvas) canvas = new OffscreenCanvas(req.width, req.height)
  if (canvas.width !== req.width || canvas.height !== req.height) {
    canvas.width = req.width
    canvas.height = req.height
  }
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, req.width, req.height)
  drawn = undefined
  if (sw?.wanted && art) {
    const [x, y] = place(req)
    const r = req.pixelRatio
    ctx.drawImage(rose(art, r), Math.round((x - HALF) * r), Math.round((y - HALF) * r))
    const p = piratePosition(req, [x, y])
    ctx.setTransform(r, 0, 0, r, p.x * r, p.y * r)
    ctx.rotate(p.angle)
    drawPirate(ctx, art, COMPASS.radius)
    drawn = { req, at: [x, y] }
  }
  return canvas.transferToImageBitmap()
}

/**
 * Send a frame, one at a time: the answer to `answering` (only while wanted;
 * otherwise the request goes unanswered), or a live frame for the latest
 * request (empty while not wanted).
 */
function send(client: ExtensionClient, answering?: OverlayRequestEvent): void {
  sending = sending.then(async () => {
    const req = answering ?? request
    if (!req || !shown || (answering && !sw?.wanted)) return
    const image = frame(req)
    try {
      const r = await client.overlays.frame({ overlayId: OVERLAY, requestId: answering?.requestId, extent: req.extent, image })
      if (r.accepted || answering) return
      // Throttled: the host takes a live frame only so often, so try once more shortly.
      if (r.reason === 'overlays.throttled') {
        clearTimeout(retry)
        retry = setTimeout(() => send(client), RETRY_MS)
      } else {
        console.debug(`compass: live frame not taken (${r.reason ?? 'refused'})`)
      }
    } catch (e) {
      image.close()
      console.warn('compass: frame not taken', e)
    }
  })
}

/** Load the pictures once; false (and try again next time) if they cannot be had. */
async function haveArt(): Promise<boolean> {
  if (art) return true
  try {
    art = await loadCompassArt()
    return true
  } catch (e) {
    console.warn('compass: pictures not loaded', e)
    return false
  }
}

/** The view settled somewhere else: put the rose back in its corner of the last image. */
function follow(client: ExtensionClient, view: MapViewEvent): void {
  center = mercator(view.center)
  if (!request || !sw?.wanted || !shown) return
  if (drawn?.req === request) {
    const [x, y] = place(request)
    if (Math.hypot(x - drawn.at[0], y - drawn.at[1]) < COMPASS.followPx) return
  }
  send(client)
}

async function main(): Promise<void> {
  const client = await connectExtension()
  if (!client.hasCapability('overlays.image')) return
  followsView = client.hasCapability('map')
  await client.subscribe(['overlay.request'], (_name, params) => {
    const req = params as OverlayRequestEvent
    if (req.overlayId !== OVERLAY) return
    request = req
    center = undefined
    // The host asks only while it shows the overlay.
    shown = true
    send(client, req)
  })
  await client.subscribe(['overlay.state'], (_name, params) => {
    const st = params as OverlayStateEvent
    if (st.overlayId !== OVERLAY) return
    shown = st.visible && !st.suspended
    if (!shown) canvas = undefined
  })
  if (followsView) await client.subscribe(['map.view'], (_name, params) => follow(client, params as MapViewEvent))
  const pirate = pirateChartReader(client)
  sw = overlaySwitch(client, {
    overlayId: OVERLAY,
    label: 'compass',
    // The setting is read only while Pirate Mode is on.
    shouldShow: async () => (await pirate()).on && (await getSettings()).pirateCompass,
    prepare: haveArt,
    // A live frame for the latest request: the rose, or one empty frame so
    // nothing is left behind should the host not hide the overlay.
    changed: async () => {
      send(client)
      await sending
    }
  })
  await watchPirateMode(client, sw)
}

void main().catch((e) => console.warn('compass: not started', e))
