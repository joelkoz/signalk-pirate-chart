import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { chartResourceName, GESTURE, isPirateModeOn, pirateCharts, pirateModeChange, pressKind } from '../src/shared/pirate-mode'
import { COMPASS_RUNTIME_URL, plotterManifest, WIDGET_URL } from '../src/plotterext'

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

test('the widget page is in the web app build, which the server serves at /signalk-pirate-chart/', () => {
  assert.ok(WIDGET_URL.startsWith('/signalk-pirate-chart/'))
  const root = join(__dirname, '..', '..')
  for (const url of [WIDGET_URL, COMPASS_RUNTIME_URL]) {
    assert.ok(url.startsWith('/signalk-pirate-chart/'))
    assert.ok(existsSync(join(root, 'web', url.replace('/signalk-pirate-chart/', ''))), `web source page for ${url}`)
  }
})

test('the pirate compass is an optional image overlay above routes, drawn by its own background runtime', () => {
  const m = plotterManifest('1.2.3') as { optional: string[]; background: Record<string, unknown>[]; overlays: Record<string, unknown>[] }
  for (const cap of ['background.iframe', 'overlays.image']) assert.ok(m.optional.includes(cap), cap)
  assert.deepEqual(m.background, [{ id: 'pirate-compass', title: 'Pirate compass', type: 'iframe', url: COMPASS_RUNTIME_URL }])
  assert.deepEqual(m.overlays, [{ id: 'pirate-compass', title: 'Pirate compass', type: 'image', runtime: 'pirate-compass', band: 'aboveResources', visible: false, opacity: 1 }])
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
