import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { chartResourceName, chartSetOf, GESTURE, isPirateModeOn, pirateCharts, pirateModeChange, pressKind, shouldReloadHost } from '../src/shared/pirate-mode'
import { OVERLAYS_RUNTIME_URL, plotterManifest, WIDGET_URL } from '../src/plotterext'

const keys = { id: 'cs-keys', name: 'Florida Keys', hasChart: true }
const bahamas = { id: 'cs-bahamas', name: 'Bahamas', hasChart: true }
const drawing = { id: 'cs-drawing', name: 'Dry Tortugas', hasChart: false }
const sets = [keys, bahamas, drawing]

const layer = (id: string, name: string, visible = false) => ({ id, name, visible, opacity: 1 })

test('pirate charts are found by our chart id or the name we serve them under, in host order', () => {
  const list = [
    layer('noaa-1', 'NOAA Miami', true),
    layer('host-opaque-7', chartResourceName(bahamas)),
    layer('cs-keys', 'renamed by the host'),
    layer('cs-drawing', chartResourceName(drawing)),
    layer('x', 'Florida Keys')
  ]
  assert.deepEqual(pirateCharts(list, sets).map((c) => c.id), ['host-opaque-7', 'cs-keys'])
  assert.deepEqual(pirateCharts(list, []), [])
})

test('on shows the topmost pirate chart and turns the symbols on', () => {
  const pirate = [layer('a', 'A'), layer('b', 'B', true)]
  assert.equal(isPirateModeOn(pirate), false, 'only the topmost pirate chart counts')
  assert.deepEqual(pirateModeChange(pirate, true), { show: ['a'], hide: [], useFantasySymbols: true })
  assert.equal(pirateModeChange([], true), null, 'nothing to show')
})

test('off hides every shown pirate chart and turns the symbols off', () => {
  const pirate = [layer('a', 'A', true), layer('b', 'B', true), layer('c', 'C')]
  assert.equal(isPirateModeOn(pirate), true)
  assert.deepEqual(pirateModeChange(pirate, false), { show: [], hide: ['a', 'b'], useFantasySymbols: false })
  assert.deepEqual(pirateModeChange([], false), { show: [], hide: [], useFantasySymbols: false })
})

test('the manifest offers one 1x1 Pirate Mode widget that needs widgets and charts', () => {
  const m = plotterManifest('1.2.3') as { apiVersion: string; version: string; requires: string[]; widgets: Record<string, unknown>[] }
  assert.equal(m.apiVersion, '1')
  assert.equal(m.version, '1.2.3')
  assert.deepEqual(m.requires, ['widgets', 'charts'])
  assert.deepEqual(m.widgets, [{ id: 'pirate-mode', title: 'Pirate Mode', type: 'iframe', url: WIDGET_URL, size: '1x1' }])
})

test('a tap reloads the host only when it changed the symbols and the host can reload', () => {
  assert.equal(shouldReloadHost(true, true), true)
  assert.equal(shouldReloadHost(true, false), false, 'an older host: the tile asks for a reload instead')
  assert.equal(shouldReloadHost(false, true), false, 'a chart-only tap (non-admin, or the setting already matched)')
  assert.equal(shouldReloadHost(false, false), false)
})

test('the widget may reload the host, but does not need to', () => {
  const m = plotterManifest('1.2.3') as { requires: string[]; optional: string[] }
  assert.ok(m.optional.includes('ui.reload'))
  assert.ok(!m.requires.includes('ui.reload'), 'a host without it still gets the widget')
})

test('the sea monster is an optional animated image overlay drawn by the one background runtime', () => {
  const m = plotterManifest('1.2.3') as { optional: string[]; background: Record<string, unknown>[]; overlays: Record<string, unknown>[] }
  for (const cap of ['background.iframe', 'overlays.image', 'map']) assert.ok(m.optional.includes(cap), cap)
  // Live frames are part of overlays.image; there is no animated capability.
  assert.ok(!m.optional.includes('overlays.animated'))
  // One runtime for both overlays: one hidden page per client.
  assert.deepEqual(m.background, [{ id: 'pirate-overlays', title: 'Pirate overlays', type: 'iframe', url: OVERLAYS_RUNTIME_URL }])
  const o = m.overlays.find((x) => x.id === 'sea-monster')!
  assert.equal(o.type, 'image')
  assert.equal(o.runtime, 'pirate-overlays')
  assert.equal(o.band, 'aboveCharts')
  // Hidden until Pirate Mode is on: the runtime shows it.
  assert.equal(o.visible, false)
  assert.ok(typeof o.preferredLiveInterval === 'number' && o.preferredLiveInterval >= 33)
  // Painted art: a quarter of the pixels on a high-density screen.
  assert.equal(o.preferredPixelRatio, 1)
})

test('the pirate compass is a plain (not animated) image overlay above routes, drawn by the one runtime', () => {
  const m = plotterManifest('1.2.3') as { background: Record<string, unknown>[]; overlays: Record<string, unknown>[] }
  const o = m.overlays.find((x) => x.id === 'pirate-compass')!
  assert.equal(o.type, 'image')
  assert.equal(o.runtime, 'pirate-overlays')
  assert.equal(o.band, 'aboveResources')
  assert.equal(o.preferredLiveInterval, undefined)
  assert.equal(o.visible, false)
  assert.equal(m.overlays.length, 2)
})

test('chartSetOf finds the chart set behind a host entry by id or served name', () => {
  assert.equal(chartSetOf(layer('cs-keys', 'whatever'), sets), keys)
  assert.equal(chartSetOf(layer('opaque', chartResourceName(bahamas)), sets), bahamas)
  assert.equal(chartSetOf(layer('opaque', 'NOAA Miami'), sets), undefined)
})

test('the widget page is in the web app build, which the server serves at /signalk-pirate-chart/', () => {
  assert.ok(WIDGET_URL.startsWith('/signalk-pirate-chart/'))
  const root = join(__dirname, '..', '..')
  for (const url of [WIDGET_URL, OVERLAYS_RUNTIME_URL]) {
    assert.ok(url.startsWith('/signalk-pirate-chart/'))
    assert.ok(existsSync(join(root, 'web', url.replace('/signalk-pirate-chart/', ''))), `web source page for ${url}`)
  }
})

test('only a quick, still press is a tap; a hold opens the widget dialog', () => {
  assert.equal(pressKind(120, 0), 'tap')
  assert.equal(pressKind(GESTURE.tapMaxMs, GESTURE.slopPx), 'tap')
  assert.equal(pressKind(GESTURE.tapMaxMs + 1, 0), 'none', 'a slow press released before the hold toggles nothing')
  assert.equal(pressKind(GESTURE.holdMs - 1, 0), 'none')
  assert.equal(pressKind(GESTURE.holdMs, 0), 'hold')
  assert.equal(pressKind(3000, 4), 'hold')
  assert.equal(pressKind(100, GESTURE.slopPx + 1), 'none', 'a drag is not a tap')
  assert.equal(pressKind(GESTURE.holdMs, GESTURE.slopPx + 1), 'none', 'nor a hold')
})
