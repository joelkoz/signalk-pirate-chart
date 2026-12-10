// The overlay switch with a fake host: setVisibility is a config save on the
// host, so it must be called only when the host's visibility differs from
// what is wanted.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ExtensionClient, OverlayRequestEvent, OverlayStateEvent } from 'signalk-plotterext-bus/extension'
import { overlaySwitch, type OverlayRuntime, type RuntimeFactory } from '../web/src/overlay-switch'

function fakeHost(opts: { refuse?: number } = {}) {
  const calls: boolean[] = []
  let refuse = opts.refuse ?? 0
  const client = {
    overlays: {
      setVisibility: async (_ids: string[], visible: boolean) => {
        calls.push(visible)
        if (refuse > 0) {
          refuse--
          throw new Error('refused')
        }
      }
    }
  } as unknown as ExtensionClient
  return { client, calls }
}

function runtime(): { load: () => Promise<RuntimeFactory>; changed: boolean[]; loads: () => number } {
  const changed: boolean[] = []
  let loads = 0
  const rt: OverlayRuntime = { changed: async (w) => void changed.push(w), onRequest: () => {}, onState: () => {} }
  return {
    load: async () => {
      loads++
      return () => rt
    },
    changed,
    loads: () => loads
  }
}

const shared = { followsView: true, pirate: async () => ({ charts: [], sets: [], on: false }) }
// Keep the warnings of the refusal tests out of the output.
console.warn = () => {}

test('a load with Pirate Mode off and the overlay hidden saves nothing, and loads no code', async () => {
  const { client, calls } = fakeHost()
  const r = runtime()
  const sw = overlaySwitch(client, 'x', 'x', r.load, shared)
  sw.hostVisible(false)
  await sw.set(false)
  await sw.set(false)
  assert.deepEqual(calls, [])
  assert.equal(r.loads(), 0)
})

test('shows once when wanted, not again while it stays wanted, hides once', async () => {
  const { client, calls } = fakeHost()
  const r = runtime()
  const sw = overlaySwitch(client, 'x', 'x', r.load, shared)
  sw.hostVisible(false)
  await sw.set(true)
  await sw.set(true)
  await sw.set(false)
  assert.deepEqual(calls, [true, false])
  assert.deepEqual(r.changed, [true, false])
})

test('a host that already shows it is not told again', async () => {
  const { client, calls } = fakeHost()
  const sw = overlaySwitch(client, 'x', 'x', runtime().load, shared)
  sw.hostVisible(true)
  await sw.set(true)
  assert.deepEqual(calls, [])
})

test('a layer hidden by hand stays hidden while wanted does not change', async () => {
  const { client, calls } = fakeHost()
  const sw = overlaySwitch(client, 'x', 'x', runtime().load, shared)
  sw.hostVisible(false)
  await sw.set(true)
  sw.hostVisible(false) // the user hides it (overlay.state)
  await sw.set(true)
  assert.deepEqual(calls, [true])
  await sw.set(false)
  // Already hidden: nothing to save.
  assert.deepEqual(calls, [true])
})

test('with the host visibility unknown, the first change sets it', async () => {
  const { client, calls } = fakeHost()
  const sw = overlaySwitch(client, 'x', 'x', runtime().load, shared)
  await sw.set(false)
  assert.deepEqual(calls, [false])
})

test('a refused setVisibility is tried again at the next check', async () => {
  const { client, calls } = fakeHost({ refuse: 1 })
  const sw = overlaySwitch(client, 'x', 'x', runtime().load, shared)
  sw.hostVisible(false)
  await sw.set(true)
  assert.equal(sw.wanted, undefined)
  await sw.set(true)
  assert.deepEqual(calls, [true, true])
  assert.equal(sw.wanted, true)
})

/** A runtime that logs what it is told, in order, and "sends" a frame for each request it gets while wanted. */
function loggingRuntime() {
  const log: string[] = []
  const frames: string[] = []
  const load = async (): Promise<RuntimeFactory> => (_client, ctx) => ({
    changed: async (w) => void log.push(`changed:${w}`),
    onRequest: (req) => {
      log.push(`request:${req.requestId}`)
      if (ctx.wanted()) frames.push(req.requestId)
    },
    onState: (st) => void log.push(`state:${st.visible}`)
  })
  return { load, log, frames }
}

const req = (requestId: string) => ({ overlayId: 'x', requestId }) as unknown as OverlayRequestEvent
const state = (visible: boolean, suspended = false) => ({ overlayId: 'x', visible, suspended }) as unknown as OverlayStateEvent

test('after a reload with the layer shown, the request that came before the code is answered', async () => {
  const { client, calls } = fakeHost()
  const r = loggingRuntime()
  const sw = overlaySwitch(client, 'x', 'x', r.load, shared)
  // The host replays its request before the code is loaded…
  sw.request(req('r1'))
  sw.hostVisible(true)
  await sw.set(true)
  // …and gets its frame, handed over before changed(true), with no config save.
  assert.deepEqual(r.log, ['request:r1', 'changed:true'])
  assert.deepEqual(r.frames, ['r1'])
  assert.deepEqual(calls, [])
  // Only once.
  await sw.set(false)
  await sw.set(true)
  assert.deepEqual(r.frames, ['r1'])
})

test('only the latest early request is kept', async () => {
  const { client } = fakeHost()
  const r = loggingRuntime()
  const sw = overlaySwitch(client, 'x', 'x', r.load, shared)
  sw.request(req('r1'))
  sw.request(req('r2'))
  sw.hostVisible(true)
  await sw.set(true)
  assert.deepEqual(r.frames, ['r2'])
})

test('an early request is dropped once the host hides or suspends the overlay', async () => {
  for (const st of [state(false), state(true, true)]) {
    const { client } = fakeHost()
    const r = loggingRuntime()
    const sw = overlaySwitch(client, 'x', 'x', r.load, shared)
    sw.request(req('r1'))
    sw.state(st)
    await sw.set(true)
    assert.deepEqual(r.frames, [])
  }
})

test('an early request waits while the overlay is not wanted', async () => {
  const { client } = fakeHost()
  const r = loggingRuntime()
  const sw = overlaySwitch(client, 'x', 'x', r.load, shared)
  sw.request(req('r1'))
  sw.hostVisible(true)
  await sw.set(false)
  assert.deepEqual(r.frames, [])
  await sw.set(true)
  assert.deepEqual(r.frames, ['r1'])
})

test('once wanted, requests and states go straight to the runtime', async () => {
  const { client } = fakeHost()
  const r = loggingRuntime()
  const sw = overlaySwitch(client, 'x', 'x', r.load, shared)
  sw.hostVisible(true)
  await sw.set(true)
  sw.request(req('r1'))
  sw.state(state(false))
  assert.deepEqual(r.log, ['changed:true', 'request:r1', 'state:false'])
  assert.deepEqual(r.frames, ['r1'])
})

test('a request during preparation replaces the one from before it, and only the latest is handed over', async () => {
  const { client } = fakeHost()
  const log: string[] = []
  let finish!: (ok: boolean) => void
  const load = async (): Promise<RuntimeFactory> => () => ({
    // The pictures take a while: a request comes in meanwhile.
    prepare: () => new Promise<boolean>((resolve) => (finish = resolve)),
    changed: async (w) => void log.push(`changed:${w}`),
    onRequest: (q) => void log.push(`request:${q.requestId}`),
    onState: () => {}
  })
  const sw = overlaySwitch(client, 'x', 'x', load, shared)
  sw.hostVisible(true)
  sw.request(req('r1'))
  const setting = sw.set(true)
  // Let the code load and preparation start.
  while (!finish) await new Promise((res) => setImmediate(res))
  sw.request(req('r2'))
  finish(true)
  await setting
  assert.deepEqual(log, ['request:r2', 'changed:true'])
})

test('while switched off, the latest request is kept for the next switch on', async () => {
  const { client } = fakeHost()
  const r = loggingRuntime()
  const sw = overlaySwitch(client, 'x', 'x', r.load, shared)
  sw.hostVisible(true)
  await sw.set(true)
  await sw.set(false)
  sw.request(req('r1'))
  sw.request(req('r2'))
  assert.deepEqual(r.frames, [])
  await sw.set(true)
  assert.deepEqual(r.frames, ['r2'])
})
