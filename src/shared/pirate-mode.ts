// Pirate Mode: the rules behind the Freeboard-SK widget, shared by the widget
// and the tests. The widget switches the topmost pirate chart and the Use
// Fantasy Symbols setting together.

import type { ChartSet } from './types'

/** The name a chart set is served under as a Signal K chart. */
export const chartResourceName = (cs: Pick<ChartSet, 'name'>): string => `${cs.name} (pirate)`

/** The fields of a host `chart.list` entry that Pirate Mode reads. */
export interface ChartEntry {
  id: string
  name: string
  visible: boolean
}

/**
 * The host's chart-list entries that are this plugin's drawn charts, in list
 * order (topmost first). Host ids are opaque, so an entry matches by our chart
 * id or, failing that, by the name we serve it under.
 */
export function pirateCharts<T extends ChartEntry>(list: readonly T[], sets: readonly Pick<ChartSet, 'id' | 'name' | 'hasChart'>[]): T[] {
  const ready = sets.filter((s) => s.hasChart)
  const ids = new Set(ready.map((s) => s.id))
  const names = new Set(ready.map(chartResourceName))
  return list.filter((c) => ids.has(c.id) || names.has(c.name))
}

/** Pirate Mode is on while the topmost pirate chart is shown. */
export const isPirateModeOn = (pirate: readonly ChartEntry[]): boolean => pirate[0]?.visible === true

export interface PirateModeChange {
  show: string[]
  hide: string[]
  useFantasySymbols: boolean
}

/**
 * What switching Pirate Mode on or off changes. On shows the topmost pirate
 * chart; off hides every pirate chart, so none is left on screen. Null when
 * there is no pirate chart to show.
 */
export function pirateModeChange(pirate: readonly ChartEntry[], on: boolean): PirateModeChange | null {
  if (on) return pirate.length ? { show: [pirate[0].id], hide: [], useFantasySymbols: true } : null
  return { show: [], hide: pirate.filter((c) => c.visible).map((c) => c.id), useFantasySymbols: false }
}

/**
 * Whether a tap should reload the host: only when it changed the symbols
 * setting (the host loads symbols at start-up), and only on a host that offers
 * ui.reload. A tap that changes only the chart never reloads.
 */
export const shouldReloadHost = (symbolsChanged: boolean, hostCanReload: boolean): boolean => symbolsChanged && hostCanReload

/**
 * The widget's gestures. A press and hold opens the host's widget dialog (where
 * the user moves or removes it), so only a quick, still press is a tap: a slow
 * press released before the hold completes, or a drag, does nothing.
 */
export const GESTURE = { tapMaxMs: 500, holdMs: 1500, slopPx: 10 } as const

export type PressKind = 'tap' | 'hold' | 'none'

/** What a press was, from how long it lasted and how far the pointer moved. */
export function pressKind(durationMs: number, movedPx: number): PressKind {
  if (movedPx > GESTURE.slopPx) return 'none'
  if (durationMs >= GESTURE.holdMs) return 'hold'
  return durationMs <= GESTURE.tapMaxMs ? 'tap' : 'none'
}

/** The chart set a host chart entry shows, matched as in pirateCharts. */
export function chartSetOf<S extends Pick<ChartSet, 'id' | 'name'>>(entry: ChartEntry, sets: readonly S[]): S | undefined {
  return sets.find((s) => s.id === entry.id) ?? sets.find((s) => chartResourceName(s) === entry.name)
}
