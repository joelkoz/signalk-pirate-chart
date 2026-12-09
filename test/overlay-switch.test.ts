// The overlay switch with a fake host: setVisibility is a config save on the
// host, so it must be called only when the host's visibility differs from
// what is wanted.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ExtensionClient } from 'signalk-plotterext-bus/extension'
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
