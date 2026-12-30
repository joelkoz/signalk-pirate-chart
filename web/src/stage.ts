// The stage: the plugin's one animated overlay (`sea-monster`), run by the
// overlay runtime (web/src/overlays.ts). The host animates only one overlay at
// a time, so everything that moves on a pirate chart shares this one: each act
// (a surfacing sea monster, a ship battle) has its own setting and timer, and
// only one plays at a time.
//
// The host asks for frames with overlay.request; between acts the stage
// answers with an empty image, and during one it sends live frames at the
// interval the host grants. While no act is wanted (Pirate Mode off, or every
// act's setting off) the overlay is hidden: the host asks for no frames, and
// it takes neither one of the host's active-overlay slots nor its one animated
// slot. An act's code is loaded the first time that act is wanted.
//
// The image is north-up and the host turns it with the map. Where the view
// settles (`map.view`) says where the screen is now and, on a host that
// reports it, how far the map has turned since the request: a pan inside the
// host's margin or a head-up turn under its threshold brings no new request.
import type { ExtensionClient, MapViewEvent, OverlayRequestEvent } from 'signalk-plotterext-bus/extension'
import { clearAspect, screenSize } from '../../src/shared/compass'
import { drawnIn } from '../../src/shared/coverage'
import { chartSetOf } from '../../src/shared/pirate-mode'
import { LivePacer, MONSTER, boundsOverlap, lonLatToMerc, type ImageBox, type Pt, type Sent, type ViewAt, type Wait } from '../../src/shared/sea-monster'
import type { PluginSettings } from '../../src/shared/settings'
import type { ChartSet } from '../../src/shared/types'
import type { OverlayRuntime, RuntimeContext, RuntimeFactory } from './overlay-switch'

/** The overlay's id: older than the battles, and kept, as hosts save the user's choices under it. */
const OVERLAY = 'sea-monster'
/** How soon an act whose turn came while another played tries again, ms. */
const BUSY_RETRY_MS = 5_000

export type Ctx = OffscreenCanvasRenderingContext2D

/** One planned performance of an act. */
export interface Scene {
  /** The curtain goes up, at `now` (performance.now). */
  start: (now: number) => void
  /** Draw this moment, in the image's CSS px. */
  draw: (ctx: Ctx, box: ImageBox, rotation: number, now: number) => void
  over: (now: number) => boolean
  /** It ended, or was cut short. */
  stop?: () => void
}

/** What an act plans with. */
export interface Stage {
  /** The host's latest request; a new object each time the view needs a new image. */
  request: () => OverlayRequestEvent | undefined
  /** Where a request's view is now. */
  viewOf: (req: OverlayRequestEvent) => ViewAt
  /** The screen's size, CSS px. */
  screen: (req: OverlayRequestEvent) => { w: number; h: number }
  /**
   * The shown pirate charts that are drawn somewhere in the view, topmost
   * first. `fresh: false` does without a new read of the plugin's chart sets.
   */
  shownCharts: (req: OverlayRequestEvent, opts?: { fresh?: boolean }) => Promise<ChartSet[]>
}

export interface Act {
  /** The wait before its next turn, ms. */
  delayMs: () => number
  /** Prepare a scene for the view as it is; undefined skips this turn. */
  plan: (stage: Stage) => Promise<Scene | undefined>
}

type ActSetting = keyof Pick<PluginSettings, 'seaMonster' | 'shipBattles'>

/** An act and the setting that switches it, loaded the first time it is wanted. */
export interface ActDef {
  label: string
  setting: ActSetting
  load: () => Promise<Act>
}

interface Slot extends ActDef {
  act?: Act
  on: boolean
  timer?: ReturnType<typeof setTimeout>
  /** Counts each switch on or off: a scene planned before one is dropped. */
  generation: number
}

/** The acts of this page's stage. */
let slots: Slot[] = []

let request: OverlayRequestEvent | undefined
/** The view's centre now (EPSG:3857), when it moved since `request`. */
let center: Pt | undefined
/** The map's rotation now, when the host reported it since `request`. */
let rotation: number | undefined
/** The last frame of a scene was not taken: the next chance sends an empty one. */
let needsClear = false
/** The host shows the overlay (visible and not suspended). */
let shown = false
/** Whether the overlay is wanted, and the page's pirate-chart reader. */
let context: RuntimeContext | undefined
let liveMs: number = MONSTER.liveIntervalMs
/** Screen width / height, from the last request that showed it clearly. */
let aspect = 16 / 10
let playing: { scene: Scene; slot: Slot } | undefined
/** From a scene's first frame until the water is left empty after it. */
let busy = false
let canvas: OffscreenCanvas | undefined
let sending: Promise<void> = Promise.resolve()

const active = (): boolean => shown && context?.wanted() === true

/** The map's rotation now: as `map.view` last reported it, else as the request had it. */
const turnedBy = (req: OverlayRequestEvent): number => rotation ?? req.rotation

/** End the scene that is playing, if any. */
function endScene(): void {
  const p = playing
  playing = undefined
  p?.scene.stop?.()
  wake()
}

/** The current frame: the scene at this moment, or nothing (`empty`). */
function frame(req: OverlayRequestEvent): { image: ImageBitmap; empty: boolean } {
  if (!canvas) canvas = new OffscreenCanvas(req.width, req.height)
  if (canvas.width !== req.width || canvas.height !== req.height) {
    canvas.width = req.width
    canvas.height = req.height
  }
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, req.width, req.height)
  const scene = playing?.scene
  if (scene) {
    ctx.setTransform(req.pixelRatio, 0, 0, req.pixelRatio, 0, 0)
    ctx.save()
    try {
      scene.draw(ctx, { extent: req.extent, resolution: req.resolution, pixelRatio: req.pixelRatio }, turnedBy(req), performance.now())
    } finally {
      ctx.restore()
    }
  }
  return { image: canvas.transferToImageBitmap(), empty: !scene }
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
      console.warn('pirate stage: frame not drawn', e)
      return { sent: 'refused', empty: false }
    }
    const { image, empty } = drawn
    try {
      const r = await client.overlays.frame({ overlayId: OVERLAY, requestId: answering?.requestId, extent: req.extent, image })
      return { sent: r.accepted ? 'accepted' : r.reason === 'overlays.throttled' ? 'throttled' : 'refused', empty }
    } catch (e) {
      image.close()
      console.warn('pirate stage: frame not taken', e)
      return { sent: 'refused', empty }
    }
  })
  sending = result.then(() => undefined)
  return result
}

/** The shown pirate charts that are drawn somewhere in the view, topmost first. */
async function shownCharts(req: OverlayRequestEvent, { fresh = true } = {}): Promise<ChartSet[]> {
  if (!context) return []
  // Fresh: a set that finished re-rendering, or was edited to new bounds, keeps its id.
  const { charts, sets } = await context.pirate({ fresh })
  // Only sets the water check answers for: a name is not unique, and a set re-rendering keeps hasChart.
  const ready = sets.filter((s) => s.hasChart && s.state === 'ready')
  return charts
    .filter((entry) => entry.visible)
    .map((entry) => chartSetOf(entry, ready))
    .filter((cs): cs is ChartSet => cs !== undefined && boundsOverlap(cs.bounds, req.bounds) && drawnIn(cs, req.zoom, req.bounds))
}

/** Where `req`'s view is now: as `map.view` last reported it, else as the request had it. */
const viewOf = (req: OverlayRequestEvent): ViewAt => ({
  center: center ?? [(req.extent[0] + req.extent[2]) / 2, (req.extent[1] + req.extent[3]) / 2],
  rotation: turnedBy(req)
})

const stage: Stage = {
  request: () => request,
  viewOf,
  screen: (req) => {
    const screen = screenSize(req, aspect)
    if (clearAspect(req.rotation)) aspect = screen.w / screen.h
    return screen
  },
  shownCharts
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
 * Play a scene as live frames, paced by `LivePacer`: at the interval the
 * host granted after the last frame it took, one quick retry after a
 * refusal, and while the view moves (refusal after refusal) a wait until it
 * settles rather than a stream of thrown-away frames.
 */
async function play(client: ExtensionClient, slot: Slot, scene: Scene): Promise<void> {
  const stats = { accepted: 0, throttled: 0, refused: 0, settles: 0 }
  const pacer = new LivePacer(() => liveMs)
  const begun = performance.now()
  busy = true
  let wait: Wait = 0
  try {
    playing = { scene, slot }
    scene.start(begun)
    for (;;) {
      await pause(wait)
      if (playing?.scene !== scene || !active() || scene.over(performance.now())) break
      const sent = await send(client)
      if (sent !== 'skipped') stats[sent]++
      wait = pacer.next(sent, performance.now())
      if (wait === 'settle') stats.settles++
    }
    const secs = (performance.now() - begun) / 1000
    console.debug(
      `${slot.label}: ${stats.accepted} frames in ${secs.toFixed(1)} s (${(stats.accepted / secs).toFixed(1)} fps; ` +
        `granted every ${liveMs} ms; ${stats.throttled} throttled, ${stats.refused} refused, ${stats.settles} waits for the view)`
    )
    if (playing?.scene === scene) endScene()
    // Leave the water empty. This frame too waits its turn, and is tried again
    // (paced the same way, so a short glide is waited out) until the host takes
    // it, or the last frame would stay up until the next request.
    needsClear = true
    // The loop above has waited already: only the retries wait.
    wait = 0
    for (let tries = 0; tries < MONSTER.clearTries && shown && needsClear; tries++) {
      await pause(wait)
      wait = pacer.next(await clear(client), performance.now())
    }
    // Still not taken (the map held or dragged for longer): `map.view` tries
    // again once the view settles, and any request's answer is empty anyway.
  } finally {
    if (playing?.scene === scene) endScene()
    busy = false
  }
}

/** Send the empty frame a scene ends with, if it is still owed. */
async function clear(client: ExtensionClient): Promise<Sent> {
  if (!needsClear || playing) return 'skipped'
  const { sent, empty } = await sendFrame(client)
  // Settled by a frame drawn empty (a new scene may have begun meanwhile), or when there is nothing to send to.
  if ((sent === 'accepted' && empty) || sent === 'skipped') needsClear = false
  return sent
}

/** Set the timer of an act's next turn; it runs only while the act is on. */
function schedule(client: ExtensionClient, slot: Slot, act: Act, delayMs = act.delayMs()): void {
  clearTimeout(slot.timer)
  const gen = slot.generation
  slot.timer = setTimeout(() => {
    void (async () => {
      let retry = busy
      if (request && active() && !busy) {
        try {
          const scene = await act.plan(stage)
          // Switched off (and maybe on again) while planning: that switch owns the act now.
          if (gen !== slot.generation) return
          // Another act began meanwhile: this one's turn comes after it.
          if (scene && busy) retry = true
          else if (scene && active()) await play(client, slot, scene)
        } catch (e) {
          console.warn(`${slot.label}: could not play`, e)
        }
      }
      if (gen === slot.generation) schedule(client, slot, act, retry ? BUSY_RETRY_MS : undefined)
    })()
  }, delayMs)
}

function switchOff(slot: Slot): void {
  slot.on = false
  slot.generation++
  clearTimeout(slot.timer)
  slot.timer = undefined
  if (playing?.slot === slot) endScene()
}

async function switchOn(client: ExtensionClient, slot: Slot): Promise<void> {
  slot.on = true
  const gen = ++slot.generation
  try {
    slot.act ??= await slot.load()
  } catch (e) {
    console.warn(`${slot.label}: not loaded`, e)
    // The next check of the settings tries again.
    if (gen === slot.generation) slot.on = false
    return
  }
  if (gen === slot.generation) schedule(client, slot, slot.act)
}

/** The stage's runtime for `acts`. One per page: its state is the module's. */
export const stageOf = (acts: readonly ActDef[]): RuntimeFactory => (client: ExtensionClient, rt: RuntimeContext): OverlayRuntime => {
  context = rt
  slots = acts.map((a) => ({ ...a, on: false, generation: 0 }))
  return {
    changed: async (wanted) => {
      // The acts are switched on by onSettings, which follows.
      if (wanted) return
      // Stop: no timers, no scene, and the water left empty should the host
      // not hide the overlay.
      for (const slot of slots) switchOff(slot)
      await send(client)
    },
    onSettings: (s) => {
      if (!context?.wanted()) return
      for (const slot of slots) {
        if (s[slot.setting] === slot.on) continue
        if (slot.on) switchOff(slot)
        else void switchOn(client, slot)
      }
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
        // An answer drawn empty (no scene on) is the empty frame.
        if (sent === 'accepted' && empty) needsClear = false
      })
    },
    onState: (st) => {
      shown = st.visible && !st.suspended
      if (st.liveInterval) liveMs = Math.max(st.liveInterval, MONSTER.liveIntervalMs)
      if (!shown) {
        // Hidden or suspended: stop, and give back the canvas memory.
        endScene()
        canvas = undefined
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
