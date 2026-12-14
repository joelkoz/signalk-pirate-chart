/// <reference types="vite/client" />
// The Pirate Mode widget (Plotter Extensions API). A tap shows the topmost
// pirate chart and turns Use Fantasy Symbols on; another tap hides the pirate
// charts and turns it off. The host must reload to pick up symbol changes, so
// after changing them the widget reloads it (capability ui.reload), or on a
// host without that says to reload.
import { connectExtension, type ChartLayer, type DisplayState, type ExtensionClient } from 'signalk-plotterext-bus/extension'
import flagSvg from '../../assets/symbols/jolly-roger.svg?raw'
import { GESTURE, isPirateModeOn, pirateCharts, pirateModeChange, pressKind, shouldReloadHost } from '../../src/shared/pirate-mode'
import { ApiError, getSettings, listChartSets, saveSettings } from './api'
import './pirate-mode.css'

const DEFAULT_CARD_ALPHA = 0.62
const RELOAD_NOTE = 'Reload to change symbols'
// The pause before the widget reloads the host: the tile shows its new state
// meanwhile, and the host has time to save the chart change it just made. A
// guess: Freeboard-SK's ui.reload doesn't yet wait for its own settings saves
// (SignalK/freeboard-sk#1584).
const RELOAD_DELAY_MS = 1500

const tile = document.getElementById('tile') as HTMLButtonElement
const stateText = document.getElementById('state')!
const noteText = document.getElementById('note')!
tile.querySelector('.flag')!.innerHTML = flagSvg

let pirate: ChartLayer[] = []
let busy = false

const note = (text: string): void => {
  noteText.textContent = text
}

function render(): void {
  const on = isPirateModeOn(pirate)
  tile.classList.toggle('on', on)
  tile.classList.toggle('off', !on)
  tile.disabled = busy
  tile.setAttribute('aria-pressed', String(on))
  stateText.textContent = pirate.length ? (on ? 'On' : 'Off') : 'No chart'
  tile.title = pirate.length ? `Pirate Mode is ${on ? 'on' : 'off'}` : 'Draw a pirate chart in the Pirate Charts web app first'
}

async function refresh(client: ExtensionClient): Promise<void> {
  const [list, sets] = await Promise.all([client.chart.list(), listChartSets().catch(() => [])])
  pirate = pirateCharts(list, sets)
  render()
}

/** Turn Use Fantasy Symbols on or off; returns the note to show, and whether the setting changed. */
async function setSymbols(on: boolean): Promise<{ note: string; changed: boolean }> {
  try {
    if ((await getSettings()).useFantasySymbols === on) return { note: '', changed: false }
    await saveSettings({ useFantasySymbols: on })
    return { note: RELOAD_NOTE, changed: true }
  } catch (e) {
    if (e instanceof ApiError && (e.status === 401 || e.status === 403)) return { note: 'Symbols: admin only', changed: false }
    console.warn('pirate-mode: could not change Use Fantasy Symbols', e)
    return { note: 'Symbols not changed', changed: false }
  }
}

/**
 * Reload the host so it loads the symbols just switched; true once the host
 * has agreed to. A tap is the user's own action, which is what the spec allows
 * ui.reload for. If the call fails, the tile asks the user to reload.
 */
async function reloadHost(client: ExtensionClient): Promise<boolean> {
  note('Reloading…')
  await refresh(client).catch(() => {})
  await new Promise((resolve) => setTimeout(resolve, RELOAD_DELAY_MS))
  try {
    await client.reload()
    return true
  } catch (e) {
    console.warn('pirate-mode: the host did not reload', e)
    note(RELOAD_NOTE)
    return false
  }
}

async function toggle(client: ExtensionClient): Promise<void> {
  busy = true
  render()
  try {
    await refresh(client)
    const change = pirateModeChange(pirate, !isPirateModeOn(pirate))
    if (!change) return note('No pirate chart')
    if (change.show.length) await client.chart.setVisibility(change.show, true)
    if (change.hide.length) await client.chart.setVisibility(change.hide, false)
    const symbols = await setSymbols(change.useFantasySymbols)
    note(symbols.note)
    if (shouldReloadHost(symbols.changed, client.hasCapability('ui.reload')) && (await reloadHost(client))) return
    await refresh(client)
  } catch (e) {
    console.warn('pirate-mode: toggle failed', e)
    note('Chart not changed')
  } finally {
    busy = false
    render()
  }
}

// The card stays dark in both host themes, as the host's widget panel does;
// only its opacity follows the host.
function applyDisplay({ panelOpacity }: DisplayState): void {
  document.documentElement.style.setProperty('--card-alpha', `${(panelOpacity ?? DEFAULT_CARD_ALPHA) * 100}%`)
}

// Pointer events in the iframe are invisible to the host, so the widget tells
// a tap (toggle) from a press and hold (the host's widget dialog, where the
// user moves or removes it) itself; see pressKind. The hold fires while the
// finger is still down, as the host's own long-press does.
function installGestures(client: ExtensionClient, onTap: () => void): void {
  const openDialog = (): void => void client.call('ui.openConfigPanel').catch(() => {})
  let press: { t: number; x: number; y: number; moved: number; held: boolean } | undefined
  let holdTimer: ReturnType<typeof setTimeout> | undefined
  const end = (): void => {
    clearTimeout(holdTimer)
    press = undefined
  }
  tile.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return
    end()
    press = { t: performance.now(), x: e.clientX, y: e.clientY, moved: 0, held: false }
    holdTimer = setTimeout(() => {
      if (!press || pressKind(GESTURE.holdMs, press.moved) !== 'hold') return
      press.held = true
      openDialog()
    }, GESTURE.holdMs)
  })
  tile.addEventListener('pointermove', (e) => {
    if (press) press.moved = Math.max(press.moved, Math.hypot(e.clientX - press.x, e.clientY - press.y))
  })
  tile.addEventListener('pointerup', () => {
    const p = press
    end()
    if (p && !p.held && pressKind(performance.now() - p.t, p.moved) === 'tap') onTap()
  })
  for (const ev of ['pointercancel', 'pointerleave'] as const) tile.addEventListener(ev, end)
  // Taps are handled on pointerup; a click with no pointer (Enter or Space on
  // the focused tile) is the keyboard's tap.
  tile.addEventListener('click', (e) => {
    if (e.detail === 0) onTap()
  })
  // Right-click opens the dialog, as on the host's empty widget cells, and a
  // touch hold never brings up the browser's own menu.
  tile.addEventListener('contextmenu', (e) => {
    e.preventDefault()
    if ((e as PointerEvent).pointerType !== 'touch') openDialog()
  })
}

async function main(): Promise<void> {
  const client = await connectExtension()
  if (client.hasCapability('display')) {
    applyDisplay(await client.display.get())
    await client.subscribe(['display.changed'], (_name, state) => applyDisplay(state as DisplayState))
  }
  // Charts change from anywhere: the host's chart list, another extension, or here.
  let pending: ReturnType<typeof setTimeout> | undefined
  await client.subscribe(['chart.**'], () => {
    clearTimeout(pending)
    pending = setTimeout(() => void refresh(client).catch(() => {}), 100)
  })
  installGestures(client, () => {
    if (!busy) void toggle(client)
  })
  await refresh(client)
}

main().catch((e) => {
  console.warn('pirate-mode: could not start', e)
  stateText.textContent = '—'
})
