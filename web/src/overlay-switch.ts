// Showing and hiding the plugin's own Plotter Extensions overlays (the pirate
// compass, the sea monster) by whether each is wanted: Pirate Mode is on and
// its setting allows it. Hidden, the host asks for no frames and the overlay
// takes none of the host's active (or animated) overlay slots.
//
// The host saves `overlays.setVisibility` as the layer's on/off choice: a
// config save. So a switch knows the host's visibility (`overlays.list` at
// start-up, then `overlay.state`) and calls it only when that differs from
// what is wanted, and acts only when "wanted" changes: a client that loads
// with Pirate Mode off saves nothing, and a user who hides the layer by hand
// keeps it hidden until the next change (or the next page load).
import type { ExtensionClient, MapViewEvent, OverlayRequestEvent, OverlayStateEvent } from 'signalk-plotterext-bus/extension'
import { isPirateModeOn, pirateCharts, type ChartEntry } from '../../src/shared/pirate-mode'
import type { PluginSettings } from '../../src/shared/settings'
import type { ChartSet } from '../../src/shared/types'
import { listChartSets } from './api'

/** One overlay's drawing, loaded the first time the overlay is wanted. */
export interface OverlayRuntime {
  /** Get what it needs to draw (its pictures); false keeps it hidden and tries again next check. */
  prepare?: () => Promise<boolean>
  /** Wanted changed, before the host is told: e.g. send one empty frame, so nothing is left behind. */
  changed: (wanted: boolean) => Promise<void>
  onRequest: (req: OverlayRequestEvent) => void
  onState: (st: OverlayStateEvent) => void
  onView?: (view: MapViewEvent) => void
  /** The settings, at each check while the overlay is wanted: for one that several settings share. */
  onSettings?: (s: PluginSettings) => void
}

/** What a runtime is given when it is created. */
export interface RuntimeContext {
  /** Is its overlay wanted now. */
  wanted: () => boolean
  /** The host reports where the view settles (`map.view`). */
  followsView: boolean
  /**
   * The host's pirate charts, read through the page's one cache; `fresh`
   * fetches the plugin's chart sets again even when the host's chart ids have
   * not changed (a set finished re-rendering, or was edited to new bounds).
   */
  pirate: (opts?: { fresh?: boolean }) => Promise<PirateCharts>
}

export type RuntimeFactory = (client: ExtensionClient, ctx: RuntimeContext) => OverlayRuntime

export interface PirateCharts {
  /** The host's charts that are pirate charts, in the host's order. */
  charts: ChartEntry[]
  /** The plugin's chart sets. */
  sets: ChartSet[]
  /** Pirate Mode: the topmost pirate chart is shown. */
  on: boolean
}

/**
 * Reads the host's pirate charts. The chart list is the host's own, so a read
 * costs no request to the server; the plugin's chart sets are fetched again
 * when the host's chart ids change, or when asked for `fresh`.
 */
export function pirateChartReader(client: ExtensionClient): (opts?: { fresh?: boolean }) => Promise<PirateCharts> {
  let cache: { key: string; sets: ChartSet[] } | undefined
  return async (opts = {}) => {
    const list = await client.chart.list()
    const key = list
      .map((c) => c.id)
      .sort()
      .join('\n')
    if (opts.fresh || cache?.key !== key) cache = { key, sets: await listChartSets() }
    const charts = pirateCharts(list, cache.sets)
    return { charts, sets: cache.sets, on: isPirateModeOn(charts) }
  }
}

export interface OverlaySwitch {
  /** Whether the overlay is wanted; undefined until the first `set`. */
  readonly wanted: boolean | undefined
  /** The runtime, once the overlay has been wanted. */
  readonly runtime: OverlayRuntime | undefined
  set: (next: boolean) => Promise<void>
  /** The host's visibility for the overlay at start-up (`overlays.list`). */
  hostVisible: (visible: boolean) => void
  /** The host asks for a frame (`overlay.request`). */
  request: (req: OverlayRequestEvent) => void
  /** The host's state for the overlay changed (`overlay.state`). */
  state: (st: OverlayStateEvent) => void
}

/**
 * The switch for one overlay. Its runtime's code is imported only the first
 * time the overlay is wanted, so a switched-off feature costs no download.
 */
export function overlaySwitch(
  client: ExtensionClient,
  overlayId: string,
  label: string,
  load: () => Promise<RuntimeFactory>,
  shared: Omit<RuntimeContext, 'wanted'>
): OverlaySwitch {
  let wanted: boolean | undefined
  let runtime: OverlayRuntime | undefined
  /** The overlay's visibility as the host has it; undefined while unknown. */
  let shownByHost: boolean | undefined
  /**
   * The host's latest request, while the overlay is not wanted yet (its code
   * loading, its pictures being prepared, or switched off). After a reload
   * with the layer already shown, the host replays its request once, before
   * the code is loaded; without it the overlay would stay empty until the
   * view next moves far enough for a new one. Only the latest is kept, so one
   * that came during preparation is not overtaken by an older one.
   */
  let pending: OverlayRequestEvent | undefined

  async function ready(): Promise<boolean> {
    try {
      runtime ??= (await load())(client, { ...shared, wanted: () => wanted === true })
      return runtime.prepare ? await runtime.prepare() : true
    } catch (e) {
      console.warn(`${label}: not loaded`, e)
      return false
    }
  }

  return {
    get wanted() {
      return wanted
    },
    get runtime() {
      return runtime
    },
    hostVisible(visible) {
      shownByHost = visible
    },
    request(req) {
      if (runtime && wanted === true) runtime.onRequest(req)
      else pending = req
    },
    state(st) {
      shownByHost = st.visible
      // Hidden or suspended: the host wants no answer to it any more.
      if (!st.visible || st.suspended) pending = undefined
      runtime?.onState(st)
    },
    async set(next) {
      if (next && !(await ready())) next = false
      if (next === wanted) return
      wanted = next
      if (next && pending && runtime) {
        // The request that came before the code: answered now it is wanted.
        const req = pending
        pending = undefined
        runtime.onRequest(req)
      }
      try {
        await runtime?.changed(next)
      } catch (e) {
        // Still show or hide it: a failed last frame must not keep a switched-off overlay on screen.
        console.warn(`${label}: could not update the overlay`, e)
      }
      // Each call is a config save on the host: only when it differs.
      if (shownByHost === next) return
      try {
        await client.overlays.setVisibility([overlayId], next)
        shownByHost = next
      } catch (e) {
        // Not applied: forget the state, so the next check tries again.
        wanted = undefined
        console.warn(`${label}: could not show or hide the overlay`, e)
      }
    }
  }
}
