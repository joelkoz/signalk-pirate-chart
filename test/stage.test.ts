// The stage the sea monster and the ship battles share, with a fake host and
// fake acts, and a real battle's reading of the ships.
import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { ExtensionClient, OverlayRequestEvent, OverlayStateEvent } from 'signalk-plotterext-bus/extension'
import type { PluginSettings } from '../src/shared/settings'
import { battleAct } from '../web/src/battle'
import type { OverlayRuntime, RuntimeContext } from '../web/src/overlay-switch'
import { stageOf, type Act, type ActDef, type Scene, type Stage } from '../web/src/stage'

console.warn = () => {}
console.debug = () => {}

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
async function until(f: () => boolean, what: string, ms = 3_000): Promise<void> {
  for (let i = 0; i < ms / 10; i++) {
    if (f()) return
    await wait(10)
  }
  assert.fail(`never: ${what}`)
}

/** What was drawn since the last transfer: the scenes' names. */
let drawn: string[] = []
class FakeCanvas {
  constructor(public width: number, public height: number) {}
  getContext(): unknown {
    return { setTransform() {}, clearRect() {}, save() {}, restore() {} }
  }
  transferToImageBitmap(): unknown {
    const image = { scenes: drawn, close() {} }
    drawn = []
    return image
  }
}
;(globalThis as Record<string, unknown>).OffscreenCanvas = FakeCanvas

const REQ = {
  overlayId: 'sea-monster', requestId: 'r', extent: [0, 0, 1000, 700], bounds: [0, 0, 0.009, 0.0063],
  width: 1000, height: 700, pixelRatio: 1, resolution: 1, zoom: 14, rotation: 0, liveInterval: 66
} as unknown as OverlayRequestEvent
const set = (seaMonster: boolean, shipBattles: boolean): PluginSettings => ({ seaMonster, shipBattles }) as PluginSettings
const state = (visible: boolean): OverlayStateEvent => ({ overlayId: 'sea-monster', visible, opacity: 1, suspended: false }) as OverlayStateEvent

function fakeAct(name: string, lengthMs: number, planMs = 0, log: string[] = []): { act: Act; log: string[] } {
  const scene = (): Scene => {
    let begun = 0
    return {
      start: (now) => {
        begun = now
        log.push('start')
      },
      draw: () => void drawn.push(name),
      over: (now) => now - begun >= lengthMs,
      stop: () => void log.push('stop')
    }
  }
  return {
    log,
    act: {
      delayMs: () => 10,
      plan: async () => {
        log.push('plan')
        await wait(planMs)
        return scene()
      }
    }
  }
}

let running: { rt: OverlayRuntime; off: () => void } | undefined
async function open(acts: ActDef[]): Promise<{ rt: OverlayRuntime; frames: string[][] }> {
  const frames: string[][] = []
  let wanted = true
  const client = {
    overlays: {
      frame: async ({ image }: { image: { scenes: string[] } }) => {
        frames.push(image.scenes)
        return { accepted: true }
      }
    }
  } as unknown as ExtensionClient
  const rt = stageOf(acts)(client, { wanted: () => wanted, followsView: true, pirate: async () => ({ charts: [], sets: [], on: true }) } as RuntimeContext)
  running = { rt, off: () => void (wanted = false) }
  await rt.changed(true)
  rt.onRequest(REQ)
  return { rt, frames }
}
afterEach(async () => {
  running?.off()
  await running?.rt.changed(false)
  running = undefined
  // Let a scene cut short send its empty frame: until then the stage is busy.
  await wait(250)
})

const def = (setting: ActDef['setting'], act: Act): ActDef => ({ label: setting, setting, load: async () => act })

test('acts play one at a time, and each ends on an empty frame', async () => {
  // Both are planned at once; the second must wait for the first to end.
  const log: string[] = []
  const a = fakeAct('monster', 300, 50, log), b = fakeAct('battle', 300, 80, log)
  const { rt, frames } = await open([def('seaMonster', a.act), def('shipBattles', b.act)])
  rt.onSettings!(set(true, true))
  await until(() => log.includes('stop'), 'a scene ends')
  await wait(400)
  const curtain = log.filter((l) => l !== 'plan')
  curtain.forEach((l, i) => assert.equal(l, i % 2 ? 'stop' : 'start', curtain.join(' ')))
  assert.ok(frames.some((f) => f.length === 1))
  assert.ok(frames.some((f, i) => i > 0 && f.length === 0 && frames[i - 1].length === 1), 'an empty frame after a scene')
})

test('an act whose turn comes while another plays gets it afterwards', async () => {
  const a = fakeAct('monster', 1_000), b = fakeAct('battle', 100, 200)
  // The monster plays once, then leaves the stage free.
  let first = true
  const once: Act = { ...a.act, delayMs: () => (first ? ((first = false), 10) : 60_000) }
  const { rt } = await open([def('seaMonster', once), def('shipBattles', b.act)])
  rt.onSettings!(set(true, true))
  await until(() => a.log.includes('start'), 'the monster plays')
  await until(() => b.log.includes('start'), 'the battle after it', 8_000)
  assert.ok(a.log.includes('stop'))
})

test('only the act whose setting is on is loaded', async () => {
  let loads = 0
  const b = fakeAct('battle', 100)
  const { rt } = await open([{ label: 'm', setting: 'seaMonster', load: async () => (loads++, fakeAct('monster', 1).act) }, def('shipBattles', b.act)])
  rt.onSettings!(set(false, true))
  await until(() => b.log.includes('start'), 'the battle plays')
  assert.equal(loads, 0)
})

test('switching an act off cuts its scene short, clears it, and it stays off', async () => {
  const b = fakeAct('battle', 60_000)
  const { rt, frames } = await open([def('shipBattles', b.act)])
  rt.onSettings!(set(false, true))
  await until(() => frames.some((f) => f.length === 1), 'a frame of the battle')
  rt.onSettings!(set(true, false))
  assert.ok(b.log.includes('stop'))
  await until(() => frames[frames.length - 1].length === 0, 'an empty frame')
  const n = b.log.length
  await wait(200)
  assert.equal(b.log.length, n)
})

test('a scene planned before its act was switched off never plays', async () => {
  const b = fakeAct('battle', 100, 100)
  const { rt } = await open([def('shipBattles', b.act)])
  rt.onSettings!(set(false, true))
  await until(() => b.log.includes('plan'), 'it plans')
  rt.onSettings!(set(true, false))
  await wait(250)
  assert.deepEqual(b.log, ['plan'])
})

test('hidden by the host it stops and sends nothing; shown again it plays again', async () => {
  const b = fakeAct('battle', 60_000)
  const { rt, frames } = await open([def('shipBattles', b.act)])
  rt.onSettings!(set(false, true))
  await until(() => frames.some((f) => f.length === 1), 'a frame of the battle')
  rt.onState(state(false))
  assert.ok(b.log.includes('stop'))
  await wait(100)
  const n = frames.length
  await wait(200)
  assert.equal(frames.length, n)
  rt.onState(state(true))
  rt.onRequest(REQ)
  await until(() => b.log.filter((l) => l === 'start').length === 2, 'a second battle')
})

test('an act that fails to load is tried again at the next check', async () => {
  const b = fakeAct('battle', 50)
  let fail = true
  const { rt } = await open([{ label: 'b', setting: 'shipBattles', load: async () => {
    if (fail) throw new Error('offline')
    return b.act
  } }])
  rt.onSettings!(set(false, true))
  await wait(20)
  fail = false
  rt.onSettings!(set(false, true))
  await until(() => b.log.includes('start'), 'it plays')
})

test('a battle ends on an alarm, on a failed read, and when a ship is gone or off the chart; it asks for its two ships by id', async () => {
  const ships = [{ id: 'a', pos: [0.003, 0.003], self: false, moving: true }, { id: 'b', pos: [0.005, 0.003], self: false, moving: true }]
  // One block, from longitude 0 eastward.
  let charts = [{ blocks: [[2048, 2047]], snapZoom: 12, minzoom: 10, maxzoom: 14 }] as never
  const moved = (lon: number): unknown => ({ quiet: false, ships: [{ ...ships[0], pos: [lon, 0.003] }, ships[1]] })
  const stage: Stage = {
    request: () => REQ,
    viewOf: () => ({ center: [500, 350], rotation: 0 }),
    screen: () => ({ w: 1000, h: 700 }),
    shownCharts: async () => charts
  }
  const realFetch = globalThis.fetch
  const urls: string[] = []
  let answer: () => unknown = () => ({ quiet: false, ships })
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    urls.push(url)
    assert.ok(init.signal, 'the read has a time limit')
    return { ok: true, status: 200, json: async () => answer() }
  }) as never
  try {
    const endings: (() => unknown)[] = [
      () => ({ quiet: true, ships: [] }),
      () => ({ quiet: false, ships: ships.slice(1) }),
      () => moved(-0.0005),
      () => {
        throw new Error('offline')
      }
    ]
    const scenes: Scene[] = []
    for (let i = 0; i < endings.length; i++) scenes.push((await battleAct.plan(stage))!)
    for (const [i, scene] of scenes.entries()) {
      answer = endings[i]
      scene.start(0)
      assert.equal(scene.over(1), false)
      await until(() => scene.over(1), `ending ${i}`, 5_000)
      scene.stop!()
    }
    answer = () => ({ quiet: false, ships })
    const sailing = (await battleAct.plan(stage))!
    answer = () => moved(0.0005)
    const reads = urls.length
    sailing.start(0)
    await until(() => urls.length > reads, 'the ships are read again', 5_000)
    await wait(50)
    assert.equal(sailing.over(1), false, 'a ship that moved but is still on the chart fights on')
    const shown = charts
    charts = [] as never
    await until(() => sailing.over(1), 'it ends when the chart is hidden', 5_000)
    sailing.stop!()
    charts = shown
    assert.ok(urls[urls.length - 1].endsWith(`&ids=${encodeURIComponent('a,b')}`))
    answer = () => ({ quiet: false, ships })
    const block = charts
    // Two blocks with the ships' own block missing between them.
    charts = [{ blocks: [[2047, 2047], [2049, 2047]], snapZoom: 12, minzoom: 10, maxzoom: 14 }] as never
    assert.equal(await battleAct.plan(stage), undefined, 'none in a gap of the chart')
    charts = [...charts, ...block] as never
    assert.ok(await battleAct.plan(stage), 'but on another chart shown there')
    answer = () => ({ quiet: true, ships })
    assert.equal(await battleAct.plan(stage), undefined, 'none starts during an alarm')
  } finally {
    globalThis.fetch = realFetch
  }
})
