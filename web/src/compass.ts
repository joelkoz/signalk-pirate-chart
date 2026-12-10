// The pirate compass overlay's drawing, run by the plugin's overlay runtime
// (web/src/overlays.ts, a Plotter Extensions background runtime), which loads
// it the first time the compass is wanted and shows the overlay only while it
// is (Pirate Mode on, setting on). Every frame the host asks for carries a
// compass rose at the screen's bottom-left corner, drawn north-up; the host
// turns the image with the map, so in head-up the rose turns with the chart.
// The pirate above it is drawn turned back by the map's rotation, so it stays
// upright on screen.
//
// A pan inside the host's margin (the map following the vessel), or a head-up
// turn under the host's 5° threshold, gets no new request: the host moves and
// turns the last image with the chart. The `map.view` event says where the
// view settled and, on a host that reports it, how far the map has turned, so
// a live frame puts the rose back in its corner and the pirate upright.
import type { ExtensionClient, MapViewEvent, OverlayRequestEvent } from 'signalk-plotterext-bus/extension'
import { clearAspect, COMPASS, mercator, piratePosition, ROSE_ART, rosePosition, screenSize } from '../../src/shared/compass'
import { drawPirate, drawRose, loadCompassArt, type CompassArt } from './compass-art'
import type { OverlayRuntime, RuntimeContext } from './overlay-switch'

const OVERLAY = 'pirate-compass'
/** How long to wait before trying a live frame the host throttled once more. */
const RETRY_MS = 250

let art: CompassArt | undefined
let request: OverlayRequestEvent | undefined
/** The view's centre now (EPSG:3857), when it moved since `request`. */
let center: [number, number] | undefined
/** The map's rotation now, when the host reported it since `request`. */
let rotation: number | undefined
/** The host reports the map's rotation in `map.view`: each settled turn is followed. */
let followsTurn = false
/** The host shows the overlay (visible and not suspended). */
let shown = false
/** Whether the rose is wanted, and whether the host reports where the view settles (without it the rose sits in by the pan margin). */
let context: Pick<RuntimeContext, 'wanted' | 'followsView'> = { wanted: () => false, followsView: false }
/** Screen width / height, from the last request that showed it clearly. */
let aspect = 16 / 10
/** Where the rose was last drawn, in image CSS px, at which map rotation, and for which request; nothing once the host refused that frame. */
let drawn: { req: OverlayRequestEvent; at: [number, number]; rotation: number } | undefined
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

/** The request, turned to the map's rotation now: its image, the screen as it is. */
const turned = (req: OverlayRequestEvent): OverlayRequestEvent => (rotation === undefined ? req : { ...req, rotation })

/** Where the rose goes in `req`'s image, for the view as it is now. */
function place(req: OverlayRequestEvent): [number, number] {
  // The screen's size from the box the host asked at; its corner at the rotation now.
  const screen = screenSize(req, aspect)
  if (clearAspect(req.rotation)) aspect = screen.w / screen.h
  return rosePosition(turned(req), screen, COMPASS.radius, { center, panMargin: !context.followsView, followsTurn })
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
  if (context.wanted() && art) {
    const [x, y] = place(req)
    const r = req.pixelRatio
    ctx.drawImage(rose(art, r), Math.round((x - HALF) * r), Math.round((y - HALF) * r))
    const p = piratePosition(turned(req), [x, y])
    ctx.setTransform(r, 0, 0, r, p.x * r, p.y * r)
    ctx.rotate(p.angle)
    drawPirate(ctx, art, COMPASS.radius)
    drawn = { req, at: [x, y], rotation: turned(req).rotation }
  }
  return canvas.transferToImageBitmap()
}

/**
 * Send a frame, one at a time: the answer to `answering` (only while wanted;
 * otherwise the request goes unanswered), or a live frame for the latest
 * request (empty while not wanted).
 */
function send(client: ExtensionClient, answering?: OverlayRequestEvent, retrying = false): void {
  // Never rejects: a failure here must not stop every later send.
  sending = sending.then(async () => {
    const req = answering ?? request
    if (!req || !shown || (answering && !context.wanted())) return
    let image: ImageBitmap
    try {
      image = frame(req)
    } catch (e) {
      // Never leave the queue failed: the next frame must still go.
      console.warn('compass: frame not drawn', e)
      return
    }
    try {
      const r = await client.overlays.frame({ overlayId: OVERLAY, requestId: answering?.requestId, extent: req.extent, image })
      if (r.accepted) return
      // Not on screen, so `follow` must not take it as drawn: the next
      // `map.view` sends another, however little the view moved.
      drawn = undefined
      if (answering) return
      // Throttled: the host takes a live frame only so often, and none while
      // the view moves. Try once more shortly; if the view was moving, the
      // `map.view` it sends on settling brings another frame anyway, so a
      // second refusal is left at that (no redrawing every few hundred ms
      // through a long glide).
      if (r.reason === 'overlays.throttled' && !retrying) {
        clearTimeout(retry)
        retry = setTimeout(() => send(client, undefined, true), RETRY_MS)
      } else {
        console.debug(`compass: live frame not taken (${r.reason ?? 'refused'})`)
      }
    } catch (e) {
      image.close()
      drawn = undefined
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

/** The view settled somewhere else: put the rose back in its corner of the last image, and the pirate upright. */
function follow(client: ExtensionClient, view: MapViewEvent): void {
  center = mercator(view.center)
  if (view.rotation !== undefined) {
    rotation = view.rotation
    followsTurn = true
  }
  if (!request || !context.wanted() || !shown) return
  if (drawn?.req === request) {
    const [x, y] = place(request)
    const turn = Math.abs(Math.atan2(Math.sin(turned(request).rotation - drawn.rotation), Math.cos(turned(request).rotation - drawn.rotation)))
    if (Math.hypot(x - drawn.at[0], y - drawn.at[1]) < COMPASS.followPx && turn < COMPASS.followRad) return
  }
  send(client)
}

export function createCompass(client: ExtensionClient, rt: RuntimeContext): OverlayRuntime {
  context = rt
  return {
    prepare: haveArt,
    // A live frame for the latest request: the rose, or one empty frame so
    // nothing is left behind should the host not hide the overlay.
    changed: async () => {
      send(client)
      await sending
    },
    onRequest: (req) => {
      request = req
      center = undefined
      rotation = undefined
      // The host asks only while it shows the overlay.
      shown = true
      send(client, req)
    },
    onState: (st) => {
      shown = st.visible && !st.suspended
      if (!shown) canvas = undefined
    },
    onView: (view) => follow(client, view)
  }
}
