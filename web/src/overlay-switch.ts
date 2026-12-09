// Showing and hiding one of the plugin's own Plotter Extensions overlays (the
// pirate compass, the sea monster) by whether it is wanted: Pirate Mode is on
// and its setting allows it. Hidden, the host asks for no frames and the
// overlay takes none of the host's active (or animated) overlay slots.
//
// The host saves `overlays.setVisibility` as the layer's on/off choice, so the
// switch acts only when "wanted" changes: a user who hides the layer by hand
// keeps it hidden until the next change.
import type { ExtensionClient } from 'signalk-plotterext-bus/extension'
import { isPirateModeOn, pirateCharts, type ChartEntry } from '../../src/shared/pirate-mode'
import type { ChartSet } from '../../src/shared/types'
import { listChartSets } from './api'

/** How often the runtimes re-read whether they are wanted (Pirate Mode; the setting while it is on). */
export const RECHECK_MS = 10_000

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

export interface OverlaySwitchOptions {
  overlayId: string
  /** Log prefix. */
  label: string
  /** Is the overlay wanted now. */
  shouldShow: () => Promise<boolean>
  /** Before showing: get what it needs (its pictures); false keeps it hidden and tries again next check. */
  prepare?: () => Promise<boolean>
  /** Wanted changed, before the host is told: e.g. send one empty frame, so nothing is left behind. */
  changed?: (wanted: boolean) => Promise<void>
}

export interface OverlaySwitch {
  /** Whether the overlay is wanted; undefined until the first check, which always sets the host's visibility. */
  readonly wanted: boolean | undefined
  /** Check again; a call during a check runs it once more afterwards, so the last event of a tap is not missed. */
  recheck: () => Promise<void>
}

export function overlaySwitch(client: ExtensionClient, opts: OverlaySwitchOptions): OverlaySwitch {
  let wanted: boolean | undefined
  let checking = false
  let dirty = false

  async function set(next: boolean): Promise<void> {
    if (next && opts.prepare && !(await opts.prepare())) next = false
    if (next === wanted) return
    wanted = next
    await opts.changed?.(next)
    try {
      await client.overlays.setVisibility([opts.overlayId], next)
    } catch (e) {
      // Not applied: forget the state, so the next check tries again.
      wanted = undefined
      console.warn(`${opts.label}: could not show or hide the overlay`, e)
    }
  }

  async function recheck(): Promise<void> {
    if (checking) {
      dirty = true
      return
    }
    checking = true
    try {
      do {
        dirty = false
        await set(await opts.shouldShow())
      } while (dirty)
    } catch (e) {
      console.warn(`${opts.label}: could not check Pirate Mode`, e)
    } finally {
      checking = false
    }
  }

  return {
    get wanted() {
      return wanted
    },
    recheck
  }
}

/**
 * Follow Pirate Mode: the host's chart events, and a timer that catches a
 * setting switched on the Configuration page, with no reload.
 */
export async function watchPirateMode(client: ExtensionClient, sw: OverlaySwitch): Promise<void> {
  await client.subscribe(['chart.visibility', 'chart.order'], () => void sw.recheck())
  setInterval(() => void sw.recheck(), RECHECK_MS)
  await sw.recheck()
}
