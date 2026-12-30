import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeSettings, parseAlias, scaleFactor, servedSymbols, settingsFrom, type PluginSettings } from '../src/shared/settings'

const IDS = ['route-end', 'kraken']
const OFF = { enabled: false, scale: 50, aliases: [] }
const ON = { enabled: true, scale: 50, aliases: [] }

test('saved options fall back to defaults, one entry per catalog id', () => {
  const defaults = { useFantasySymbols: false, seaMonster: true, shipBattles: false, pirateCompass: true, renderWorkers: 0, symbols: { 'route-end': ON, kraken: ON } }
  assert.deepEqual(settingsFrom(undefined, IDS), defaults, 'every symbol on, the master switch off')
  assert.deepEqual(settingsFrom({ renderWorkers: -2, symbols: [] }, IDS), defaults)
  assert.deepEqual(settingsFrom({ useFantasySymbols: false, renderWorkers: 2.5, symbols: { kraken: { enabled: 'yes', scale: 101 } } }, IDS), defaults)
  assert.deepEqual(
    settingsFrom({ useFantasySymbols: true, renderWorkers: 3, symbols: { kraken: { enabled: false, scale: 80, aliases: [] }, gone: { enabled: true, scale: 50, aliases: [] } } }, IDS),
    { useFantasySymbols: true, seaMonster: true, shipBattles: false, pirateCompass: true, renderWorkers: 3, symbols: { 'route-end': ON, kraken: { enabled: false, scale: 80, aliases: [] } } },
    'a symbol the saved settings do not name yet (a new one) starts on'
  )
})

test('a partial update changes only what it names', () => {
  const cur: PluginSettings = { useFantasySymbols: true, seaMonster: true, shipBattles: false, pirateCompass: true, renderWorkers: 2, symbols: { 'route-end': OFF, kraken: { enabled: true, scale: 70, aliases: [] } } }
  assert.deepEqual(mergeSettings(cur, { symbols: { 'route-end': { enabled: true } } }), {
    useFantasySymbols: true,
    seaMonster: true,
    shipBattles: false,
    pirateCompass: true,
    renderWorkers: 2,
    symbols: { 'route-end': { enabled: true, scale: 50, aliases: [] }, kraken: { enabled: true, scale: 70, aliases: [] } }
  })
  assert.deepEqual(mergeSettings(cur, { symbols: { kraken: { scale: 0 } }, renderWorkers: 0, extra: 'ignored' }), {
    useFantasySymbols: true,
    seaMonster: true,
    shipBattles: false,
    pirateCompass: true,
    renderWorkers: 0,
    symbols: { 'route-end': OFF, kraken: { enabled: true, scale: 0, aliases: [] } }
  })
  assert.deepEqual(mergeSettings(cur, {}), cur)
  assert.equal(cur.symbols.kraken.scale, 70, 'the current settings are not mutated')
})

test('wrong types, unknown symbols and out-of-range values are rejected', () => {
  const cur = settingsFrom({}, IDS)
  for (const body of [null, [], 'x', 3]) assert.equal(typeof mergeSettings(cur, body), 'string', JSON.stringify(body))
  for (const body of [
    { renderWorkers: -1 }, { renderWorkers: 17 }, { renderWorkers: 1.5 }, { renderWorkers: '2' },
    { symbols: [] }, { symbols: { nope: { enabled: true } } }, { symbols: { kraken: true } },
    { symbols: { kraken: { enabled: 1 } } }, { symbols: { kraken: { scale: -1 } } }, { symbols: { kraken: { scale: 101 } } },
    { symbols: { kraken: { scale: 2.5 } } }, { symbols: { kraken: { scale: '50' } } },
    { useFantasySymbols: 'false' }, { useFantasySymbols: 0 }, { useFantasySymbols: null },
    { seaMonster: 'off' }, { seaMonster: 1 }, { shipBattles: 'on' }, { shipBattles: 1 }, { pirateCompass: 'on' }, { pirateCompass: 0 }
  ]) {
    assert.equal(typeof mergeSettings(cur, body), 'string', JSON.stringify(body))
  }
})

test('scale 0, 50 and 100 mean half, the same and double', () => {
  assert.equal(scaleFactor(0), 0.5)
  assert.equal(scaleFactor(50), 1)
  assert.equal(scaleFactor(100), 2)
  assert.ok(scaleFactor(25) > 0.5 && scaleFactor(25) < 1)
})

test('Use Fantasy Symbols is off unless saved on, and off serves no symbol at all', () => {
  assert.equal(settingsFrom({}, IDS).useFantasySymbols, false, 'a new install serves nothing')
  assert.equal(settingsFrom({ useFantasySymbols: 'no' }, IDS).useFantasySymbols, false)
  const v090 = settingsFrom({ renderWorkers: 0, symbols: { 'route-end': OFF, kraken: { enabled: true, scale: 80, aliases: [] } } }, IDS)
  assert.equal(v090.useFantasySymbols, true, 'settings saved before the switch existed keep their symbols')
  assert.deepEqual(servedSymbols(v090), { 'route-end': OFF, kraken: { enabled: true, scale: 80, aliases: [] } })
  assert.deepEqual(servedSymbols(settingsFrom({}, IDS)), {})
  const on = settingsFrom({ useFantasySymbols: true, symbols: { 'route-end': OFF, kraken: { enabled: true, scale: 80, aliases: [] } } }, IDS)
  assert.deepEqual(servedSymbols(on), on.symbols)
  const off = mergeSettings(on, { useFantasySymbols: false }) as PluginSettings
  assert.equal(off.useFantasySymbols, false)
  assert.deepEqual(servedSymbols(off), {}, 'nothing is served, even the switched-on kraken')
  assert.deepEqual(off.symbols, on.symbols, 'each symbol keeps its own setting')
  assert.equal(settingsFrom(off, IDS).useFantasySymbols, false, 'off survives a save and reload')
  assert.deepEqual(servedSymbols(mergeSettings(off, { useFantasySymbols: true }) as PluginSettings), on.symbols)
})

test('aliases: a bare id gets fsk:, reserved namespaces and malformed text are refused', () => {
  assert.deepEqual(parseAlias(' real-port '), { alias: 'fsk:real-port' })
  assert.deepEqual(parseAlias('binnacle:marina'), { alias: 'binnacle:marina' })
  for (const bad of ['pirate:kraken', 'default:marina', 'fsk:', 'two words', 'Fsk:x', 'a:b:c']) assert.ok('error' in parseAlias(bad), bad)
})

test('aliases are saved per symbol, replace the list, and belong to one symbol only', () => {
  const cur = settingsFrom({}, IDS)
  const next = mergeSettings(cur, { symbols: { kraken: { aliases: ['fsk:real-port', 'fsk:virtual-port', 'fsk:real-port'] } } }) as PluginSettings
  assert.deepEqual(next.symbols.kraken.aliases, ['fsk:real-port', 'fsk:virtual-port'], 'duplicates dropped')
  assert.deepEqual((mergeSettings(next, { symbols: { kraken: { aliases: [] } } }) as PluginSettings).symbols.kraken.aliases, [])
  assert.match(String(mergeSettings(next, { symbols: { 'route-end': { aliases: ['fsk:real-port'] } } })), /one symbol only/)
  assert.deepEqual(
    (mergeSettings(next, { symbols: { kraken: { aliases: [] }, 'route-end': { aliases: ['fsk:real-port'] } } }) as PluginSettings).symbols['route-end'].aliases,
    ['fsk:real-port'],
    'moving an alias in one save is fine'
  )
  for (const aliases of ['fsk:x', [1], ['real-port'], ['pirate:kraken'], Array.from({ length: 21 }, (_, i) => `fsk:a${i}`)]) {
    assert.equal(typeof mergeSettings(cur, { symbols: { kraken: { aliases } } }), 'string', JSON.stringify(aliases))
  }
  assert.deepEqual(
    settingsFrom({ symbols: { kraken: { aliases: ['fsk:real-port', 'bad alias', 7, 'fsk:real-port'] } } }, IDS).symbols.kraken.aliases,
    ['fsk:real-port'],
    'saved junk is dropped on load'
  )
})

test('the sea monster is on unless saved off, and can be switched alone', () => {
  assert.equal(settingsFrom({}, IDS).seaMonster, true)
  assert.equal(settingsFrom({ seaMonster: 'no' }, IDS).seaMonster, true)
  const off = settingsFrom({ seaMonster: false }, IDS)
  assert.equal(off.seaMonster, false)
  const on = mergeSettings(off, { seaMonster: true }) as PluginSettings
  assert.equal(on.seaMonster, true)
  assert.deepEqual({ ...on, seaMonster: false }, off, 'nothing else changed')
})

test('the pirate compass is on unless saved off, and can be switched alone', () => {
  assert.equal(settingsFrom({}, IDS).pirateCompass, true)
  assert.equal(settingsFrom({ pirateCompass: 'no' }, IDS).pirateCompass, true)
  const off = settingsFrom({ pirateCompass: false }, IDS)
  assert.equal(off.pirateCompass, false)
  const on = mergeSettings(off, { pirateCompass: true }) as PluginSettings
  assert.equal(on.pirateCompass, true)
  assert.deepEqual({ ...on, pirateCompass: false }, off, 'nothing else changed')
})

test('ship battles are off unless saved on, and can be switched', () => {
  assert.equal(settingsFrom({}, IDS).shipBattles, false)
  assert.equal(settingsFrom({ shipBattles: 'yes' }, IDS).shipBattles, false)
  const off = settingsFrom({}, IDS)
  const on = mergeSettings(off, { shipBattles: true }) as PluginSettings
  assert.equal(on.shipBattles, true)
  assert.equal(settingsFrom(on, IDS).shipBattles, true)
  assert.deepEqual({ ...on, shipBattles: false }, off, 'nothing else changed')
})
