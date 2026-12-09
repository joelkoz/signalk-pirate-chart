// Showing and hiding the plugin's own Plotter Extensions overlays (the pirate
// compass, the sea monster) by whether each is wanted: Pirate Mode is on and
// its setting allows it. Hidden, the host asks for no frames and the overlay
// takes none of the host's active (or animated) overlay slots.
//
// The host saves `overlays.setVisibility` as the layer's on/off choice, so a
// switch acts only when "wanted" changes: a user who hides the layer by hand
// keeps it hidden until the next change.
import type { ExtensionClient, MapViewEvent, OverlayRequestEvent, OverlayStateEvent } from 'signalk-plotterext-bus/extension'
import { isPirateModeOn, pirateCharts, type ChartEntry } from '../../src/shared/pirate-mode'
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
}

/** What a runtime is given when it is created. */
export interface RuntimeContext {
  /** Is its overlay wanted now. */
  wanted: () => boolean
  /** The host reports where the view settles (`map.view`). */
  followsView: boolean
  /** The host's pirate charts, read through the page's one cache. */
  pirate: () => Promise<PirateCharts>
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
 * only when the host's chart ids change.
 */
export function pirateChartReader(client: ExtensionClient): () => Promise<PirateCharts> {
  let cache: { key: string; sets: ChartSet[] } | undefined
  return async () => {
    const list = await client.chart.list()
    const key = list
      .map((c) => c.id)
      .sort()
      .join('\n')
    if (cache?.key !== key) cache = { key, sets: await listChartSets() }
    const charts = pirateCharts(list, cache.sets)
    return { charts, sets: cache.sets, on: isPirateModeOn(charts) }
  }
}

export interface OverlaySwitch {
  /** Whether the overlay is wanted; undefined until the first `set`, which always sets the host's visibility. */
  readonly wanted: boolean | undefined
  /** The runtime, once the overlay has been wanted. */
  readonly runtime: OverlayRuntime | undefined
  set: (next: boolean) => Promise<void>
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
    async set(next) {
      if (next && !(await ready())) next = false
      if (next === wanted) return
      wanted = next
      try {
        await runtime?.changed(next)
      } catch (e) {
        // Still show or hide it: a failed last frame must not keep a switched-off overlay on screen.
        console.warn(`${label}: could not update the overlay`, e)
      }
      try {
        await client.overlays.setVisibility([overlayId], next)
      } catch (e) {
        // Not applied: forget the state, so the next check tries again.
        wanted = undefined
        console.warn(`${label}: could not show or hide the overlay`, e)
      }
    }
  }
}
