import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { JobRunner } from '../src/jobs'
import { MBTiles } from '../src/mbtiles'
import { planFromTiles, type TileRange } from '../src/shared/grid'
import type { ChartSet } from '../src/shared/types'
import type { Fetch } from '../src/source/openfreemap'
import { chartSetId, Store } from '../src/store'

const FIXTURE = join(__dirname, '..', '..', 'test', 'fixtures', 'big-pine-z12.mbtiles')
const TILE_URL = 'https://tiles.example/planet/v1/{z}/{x}/{y}.pbf'

function fixtureTiles() {
  const db = new DatabaseSync(FIXTURE, { readOnly: true })
  const meta = JSON.parse((db.prepare("SELECT value FROM metadata WHERE name = 'plan'").get() as { value: string }).value)
  db.close()
  return meta.tiles
}

/** Serves the fixture's tiles as if it were OpenFreeMap. */
function fixtureFetch(): { impl: Fetch; count: () => number } {
  const src = new MBTiles(FIXTURE, { readonly: true })
  let n = 0
  const impl = (async (input: string | URL | Request) => {
    const url = String(input)
    if (url.endsWith('/planet')) return new Response(JSON.stringify({ tiles: [TILE_URL] }))
    n++
    const m = /\/(\d+)\/(\d+)\/(\d+)\.pbf$/.exec(url)!
    const data = src.get(+m[1], +m[2], +m[3])
    return data ? new Response(new Uint8Array(data)) : new Response('', { status: 404 })
  }) as Fetch
  return { impl, count: () => n }
}

function newChartSet(store: Store, name: string): ChartSet {
  const plan = planFromTiles(fixtureTiles(), 12, 12)
  const cs: ChartSet = {
    id: chartSetId(name, (id) => store.has(id)),
    name,
    minzoom: 12,
    maxzoom: 12,
    snapZoom: plan.snapZoom,
    blocks: plan.blocks,
    bounds: plan.bounds,
    seed: 42,
    source: { provider: 'openfreemap' },
    state: 'queued',
    progress: { done: 0, total: 0 },
    error: null,
    styleVersion: null,
    hasChart: false,
    created: new Date().toISOString()
  }
  store.save(cs)
  return cs
}

const waitFor = async (pred: () => boolean, ms = 60000): Promise<void> => {
  const end = Date.now() + ms
  while (!pred()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((r) => setTimeout(r, 20))
  }
}

test('a chart set downloads, renders on workers, and becomes ready', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pirate-jobs-'))
  const store = new Store(root)
  const f = fixtureFetch()
  const released: string[] = []
  const jobs = new JobRunner(store, { userAgent: 'test', workers: 2, fetchImpl: f.impl, log: () => {}, onChange: () => {}, releaseChart: (id) => released.push(id) })
  const cs = newChartSet(store, 'Big Pine')
  assert.equal(store.chartVersion(cs.id), undefined)
  jobs.enqueue(cs.id)
  await waitFor(() => store.get(cs.id)!.state === 'ready' || store.get(cs.id)!.state === 'error')
  const done = store.get(cs.id)!
  assert.equal(done.state, 'ready', done.error ?? '')
  assert.equal(done.hasChart, true)
  assert.equal(done.source.tileUrl, TILE_URL)
  assert.equal(f.count(), 16)
  assert.deepEqual(released, [cs.id])
  const p = store.paths(cs.id)
  assert.ok(!existsSync(p.chartTmp))
  const chart = new MBTiles(p.chart, { readonly: true })
  for (const [x, y] of planFromTiles(fixtureTiles(), 12, 12).zooms[0].render) {
    const t = Buffer.from(chart.get(12, x, y)!)
    assert.equal(t.subarray(0, 4).toString(), 'RIFF')
    assert.equal(t.subarray(8, 12).toString(), 'WEBP')
  }
  chart.close()

  // The chart's tag (in its tile URL) holds while it is only saved again...
  const version = store.chartVersion(cs.id)
  assert.match(version!, /^[0-9a-z]+$/)
  store.save(store.get(cs.id)!)
  assert.equal(new Store(root).chartVersion(cs.id), version)

  // A re-roll re-renders from the cache without downloading again.
  store.get(cs.id)!.seed = 43
  jobs.enqueue(cs.id)
  await waitFor(() => store.get(cs.id)!.state === 'ready' && released.length === 2)
  assert.equal(f.count(), 16)
  // ...and is new once the chart is, so browsers fetch the new tiles.
  assert.notEqual(store.chartVersion(cs.id), version)

  // State survives a reload of the store.
  assert.equal(new Store(root).get(cs.id)!.state, 'ready')
  jobs.stop()
  rmSync(root, { recursive: true })
})

test('editing the area downloads only new source tiles and prunes the rest', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pirate-jobs-'))
  const store = new Store(root)
  const f = fixtureFetch()
  let rendered = 0
  const jobs = new JobRunner(store, { userAgent: 'test', workers: 1, fetchImpl: f.impl, log: () => {}, onChange: () => {}, releaseChart: () => rendered++ })
  const cs = newChartSet(store, 'Grow me')
  const full: TileRange = fixtureTiles()
  const setTiles = (tiles: TileRange): void => {
    const plan = planFromTiles(tiles, 12, 12)
    Object.assign(store.get(cs.id)!, { blocks: plan.blocks, bounds: plan.bounds })
  }
  const ready = (renders: number) => waitFor(() => store.get(cs.id)!.state === 'ready' && rendered === renders)
  const cached = (): number => sourceCount(store.paths(cs.id).source)

  // One render tile: a 3x3 ring of source tiles.
  setTiles({ x0: full.x0, y0: full.y0, x1: full.x0, y1: full.y0 })
  jobs.enqueue(cs.id)
  await ready(1)
  assert.equal(f.count(), 9)

  // Grown to 2x2: only the 7 new source tiles of the 4x4 ring are fetched.
  setTiles(full)
  jobs.enqueue(cs.id)
  await ready(2)
  assert.equal(f.count(), 16)
  assert.equal(cached(), 16)
  assert.equal(store.get(cs.id)!.seed, 42)

  // Shrunk back: nothing is fetched and the cache keeps only the 9 it needs.
  setTiles({ x0: full.x0, y0: full.y0, x1: full.x0, y1: full.y0 })
  jobs.enqueue(cs.id)
  await ready(3)
  assert.equal(f.count(), 16)
  assert.equal(cached(), 9)
  jobs.stop()
  rmSync(root, { recursive: true })
})

const sourceCount = (file: string): number => {
  const db = new DatabaseSync(file, { readOnly: true })
  const n = (db.prepare('SELECT COUNT(*) AS n FROM tiles').get() as { n: number }).n
  db.close()
  return Number(n)
}

test('cancelling marks the chart set cancelled and leaves no temp file', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pirate-jobs-'))
  const store = new Store(root)
  const f = fixtureFetch()
  const jobs = new JobRunner(store, { userAgent: 'test', workers: 1, fetchImpl: f.impl, log: () => {}, onChange: () => {}, releaseChart: () => {} })
  const cs = newChartSet(store, 'Cancel me')
  jobs.enqueue(cs.id)
  await waitFor(() => store.get(cs.id)!.state === 'rendering' || store.get(cs.id)!.state === 'ready')
  jobs.cancel(cs.id)
  await waitFor(() => ['cancelled', 'ready'].includes(store.get(cs.id)!.state))
  // The 4-tile render can occasionally finish before the cancel lands.
  if (store.get(cs.id)!.state === 'cancelled') assert.ok(!existsSync(store.paths(cs.id).chartTmp))
  jobs.stop()
  rmSync(root, { recursive: true })
})

test('chart set ids are slugs, unique, prefixed', () => {
  const taken = new Set(['pirate-florida-keys'])
  assert.equal(chartSetId('Florida Keys', (id) => taken.has(id)), 'pirate-florida-keys-2')
  assert.equal(chartSetId('Île d’Oléron!', () => false), 'pirate-ile-d-oleron')
  assert.equal(chartSetId('???', () => false), 'pirate-chart')
})
