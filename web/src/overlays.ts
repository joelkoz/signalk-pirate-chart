// The one background runtime behind the plugin's map overlays (Plotter
// Extensions): the pirate compass, and the stage the sea monster and the ship
// battles share. One hidden page, one
// connection and one check of Pirate Mode serve both, so a client pays for one
// runtime however many overlays are on.
//
// Each overlay is declared hidden and shown only while it is wanted: Pirate
// Mode is on and its setting (one of its settings) is on. An overlay's drawing code and pictures
// load the first time it is wanted; switched off, it costs nothing more than
// this page.
//
// The check runs on the host's chart events, and on a timer that catches a
// setting switched on the Configuration page with no reload: every 10 s while
// Pirate Mode is on (the chart list, plus one read of the settings for both
// overlays), every 60 s while it is off (the host's own chart list only, no
// request to the server).
import { connectExtension, type MapViewEvent, type OverlayRequestEvent, type OverlayStateEvent } from 'signalk-plotterext-bus/extension'
import type { PluginSettings } from '../../src/shared/settings'
import { getSettings } from './api'
import { overlaySwitch, pirateChartReader, type RuntimeFactory } from './overlay-switch'
import type { ActDef } from './stage'

/** How often to check again while Pirate Mode is on, and while it is off, ms. */
export const RECHECK_MS = { on: 10_000, off: 60_000 } as const

interface Feature {
  overlayId: string
  label: string
  /** Whether the settings want it, for every client. */
  wanted: (s: PluginSettings) => boolean
  load: () => Promise<RuntimeFactory>
}

const ACTS: ActDef[] = [
  { label: 'sea-monster', setting: 'seaMonster', load: async () => (await import('./sea-monster')).monsterAct },
  { label: 'battle', setting: 'shipBattles', load: async () => (await import('./battle')).battleAct }
]

const FEATURES: Feature[] = [
  { overlayId: 'pirate-compass', label: 'compass', wanted: (s) => s.pirateCompass, load: async () => (await import('./compass')).createCompass },
  // The sea monster and the ship battles share one overlay: the host animates only one.
  { overlayId: 'sea-monster', label: 'pirate stage', wanted: (s) => s.seaMonster || s.shipBattles, load: async () => (await import('./stage')).stageOf(ACTS) }
]

async function main(): Promise<void> {
  const client = await connectExtension()
  if (!client.hasCapability('overlays.image')) return
  const followsView = client.hasCapability('map')
  const pirate = pirateChartReader(client)
  const switches = FEATURES.map((f) => ({ f, sw: overlaySwitch(client, f.overlayId, f.label, f.load, { followsView, pirate }) }))
  const byId = (id: string) => switches.find((s) => s.f.overlayId === id)?.sw

  // One subscription per event for the page, routed by overlay: the host
  // delivers an event once per subscription.
  await client.subscribe(['overlay.request'], (_name, params) => {
    const req = params as OverlayRequestEvent
    // Kept by the switch until the overlay's code is loaded.
    byId(req.overlayId)?.request(req)
  })
  await client.subscribe(['overlay.state'], (_name, params) => {
    const st = params as OverlayStateEvent
    byId(st.overlayId)?.state(st)
  })
  // The host's visibility at start-up, so a switch calls setVisibility (a
  // config save) only when it must. Unknown, the first change sets it.
  try {
    for (const o of await client.overlays.list()) byId(o.id)?.hostVisible(o.visible)
  } catch (e) {
    console.debug('pirate overlays: overlay state not read', e)
  }
  if (followsView) {
    await client.subscribe(['map.view'], (_name, params) => {
      for (const { sw } of switches) sw.runtime?.onView?.(params as MapViewEvent)
    })
  }

  let pirateOn = false
  let checking = false
  let dirty = false
  let timer: ReturnType<typeof setTimeout> | undefined

  /** Check what is wanted; a call during a check runs it once more afterwards, so the last event of a tap is not missed. */
  async function recheck(): Promise<void> {
    if (checking) {
      dirty = true
      return
    }
    checking = true
    try {
      do {
        dirty = false
        const { on } = await pirate()
        pirateOn = on
        // The settings are read only while Pirate Mode is on, once for both.
        const settings = on ? await getSettings() : undefined
        for (const { f, sw } of switches) {
          await sw.set(settings !== undefined && f.wanted(settings))
          if (settings) sw.runtime?.onSettings?.(settings)
        }
      } while (dirty)
    } catch (e) {
      console.warn('pirate overlays: could not check Pirate Mode', e)
    } finally {
      checking = false
    }
    clearTimeout(timer)
    timer = setTimeout(() => void recheck(), pirateOn ? RECHECK_MS.on : RECHECK_MS.off)
  }

  // Pirate Mode is a chart's visibility.
  await client.subscribe(['chart.visibility', 'chart.order'], () => void recheck())
  await recheck()
}

void main().catch((e) => console.warn('pirate overlays: not started', e))
