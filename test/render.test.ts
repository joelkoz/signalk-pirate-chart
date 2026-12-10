import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { decodeTile, type MvtLayer } from '../src/mvt'
import { MBTiles } from '../src/mbtiles'
import { planFromBlocks, planFromTiles, type Block, type ChartPlan } from '../src/shared/grid'
import { coastCrossesBox, coastInBox, oceanRings, inOcean, type Ring } from '../src/render/geometry'
import { TileRenderer } from '../src/render/renderer'
import { PAD_PX, TILE_PX } from '../src/render/constants'

const FIXTURE = join(__dirname, '..', '..', 'test', 'fixtures', 'big-pine-z12.mbtiles')

function fixturePlan() {
  const db = new DatabaseSync(FIXTURE, { readOnly: true })
  const meta = JSON.parse((db.prepare("SELECT value FROM metadata WHERE name = 'plan'").get() as { value: string }).value)
  db.close()
  return planFromTiles(meta.tiles, meta.minzoom, meta.maxzoom)
}

const spec = (plan: ChartPlan) => ({ sourceFile: FIXTURE, blocks: plan.blocks, minzoom: plan.minzoom, maxzoom: plan.maxzoom })

test('decodes a real OpenMapTiles tile', () => {
  const plan = fixturePlan()
  const { x0, y0 } = plan.zooms[0].render.bbox
  const src = new MBTiles(FIXTURE, { readonly: true })
  const layers = decodeTile(src.getVector(12, x0, y0)!)
  src.close()
  const water = layers.get('water')!
  assert.equal(water.extent, 4096)
  assert.ok(water.features.some((f) => f.type === 3 && f.properties.class === 'ocean'))
  const names = new Set<string>()
  const source = plan.zooms[0].source.bbox
  for (let tx = source.x0; tx <= source.x1; tx++) {
    const s = new MBTiles(FIXTURE, { readonly: true })
    const l = decodeTile(s.getVector(12, tx, y0)!).get('place')
    s.close()
    for (const f of l?.features ?? []) names.add(String(f.properties.name))
  }
  assert.ok([...names].some((n) => /Pine Key/.test(n)), [...names].join(', '))
})

// Square tile, extent 16: an ocean polygon covering the whole tile with its
// buffer, and a small island hole in the middle.
const synthetic = (): MvtLayer => ({
  name: 'water',
  extent: 16,
  features: [{
    type: 3,
    properties: { class: 'ocean' },
    geometry: [
      [-4, -4, 20, -4, 20, 20, -4, 20, -4, -4],
      [6, 6, 6, 10, 10, 10, 10, 6, 6, 6]
    ]
  }]
})

test('clipping makes the tile edge artificial and keeps islands as coastline', () => {
  const rings = oceanRings(synthetic(), 3, 5)
  assert.equal(rings.length, 2)
  const [outer, island] = rings
  assert.equal(outer.tier, 2)
  assert.ok(outer.coast.every((c) => c === 0), 'clipped tile edge is never inked')
  assert.ok(island.coast.every((c) => c === 1), 'island coastline is inked')
  assert.equal(outer.minX, 3 * TILE_PX)
  assert.equal(outer.maxY, 6 * TILE_PX)
  // The island hole is land: even-odd says not ocean.
  assert.equal(inOcean(rings, 3 * TILE_PX + 128, 5 * TILE_PX + 128), false)
  assert.equal(inOcean(rings, 3 * TILE_PX + 10, 5 * TILE_PX + 10), true)
})

test('lakes, rivers and other classes are not ocean', () => {
  const layer = synthetic()
  layer.features[0].properties.class = 'lake'
  assert.equal(oceanRings(layer, 0, 0).length, 0)
})

function pixels(r: TileRenderer, z: number, x: number, y: number): Uint8ClampedArray {
  const W = TILE_PX + 2 * PAD_PX
  return r.renderPadded(z, x, y).getContext('2d').getImageData(0, 0, W, W).data
}

test('adjacent tiles agree pixel for pixel across their shared edges', () => {
  const plan = fixturePlan()
  const { x0, y0 } = plan.zooms[0].render.bbox
  const r = new TileRenderer({ ...spec(plan), seed: 7 })
  const W = TILE_PX + 2 * PAD_PX
  const BAND = 8 // px either side of the shared edge
  const a = pixels(r, 12, x0, y0)
  const right = pixels(r, 12, x0 + 1, y0)
  const below = pixels(r, 12, x0, y0 + 1)
  let worst = 0
  let differing = 0
  const compare = (ia: number, ib: number, other: Uint8ClampedArray) => {
    let m = 0
    for (let k = 0; k < 4; k++) m = Math.max(m, Math.abs(a[ia + k] - other[ib + k]))
    worst = Math.max(worst, m)
    if (m) differing++
  }
  for (let row = PAD_PX; row < PAD_PX + TILE_PX; row++)
    for (let d = -BAND; d < BAND; d++) compare((row * W + PAD_PX + TILE_PX + d) * 4, (row * W + PAD_PX + d) * 4, right)
  for (let col = PAD_PX; col < PAD_PX + TILE_PX; col++)
    for (let d = -BAND; d < BAND; d++) compare(((PAD_PX + TILE_PX + d) * W + col) * 4, ((PAD_PX + d) * W + col) * 4, below)
  r.close()
  // Each tile adds its neighbours' rings to its paths in a different order, so
  // anti-aliasing can round a pixel or two differently: invisible, and bounded here.
  const total = 2 * TILE_PX * 2 * BAND
  assert.ok(worst <= 6, `largest channel difference at the seams: ${worst}`)
  assert.ok(differing < total / 100, `${differing} of ${total} seam pixels differ`)
})

test('same seed renders identical bytes; another seed changes the seeded art', () => {
  const plan = fixturePlan()
  const { x0, y0 } = plan.zooms[0].render.bbox
  const one = () => {
    const r = new TileRenderer({ ...spec(plan), seed: 7 })
    const b = r.renderTile(12, x0 + 1, y0)
    r.close()
    return b
  }
  assert.ok(one().equals(one()))
  const other = new TileRenderer({ ...spec(plan), seed: 8 })
  const b = other.renderTile(12, x0 + 1, y0)
  other.close()
  assert.ok(!b.equals(one()))
  assert.equal(readFileSync(FIXTURE).length > 0, true)
})

test('compass roses are placed at detail zooms, wholly inside the rendered tiles', () => {
  // Source tiles that are absent are open sea, so an empty source is all ocean.
  const dir = mkdtempSync(join(tmpdir(), 'pirate-test-'))
  const sourceFile = join(dir, 'source.mbtiles')
  new MBTiles(sourceFile).close()
  const blocks: Block[] = [] // 8 x 8 blocks of mid-Atlantic, at snapZoom
  for (let y = 800; y < 808; y++) for (let x = 600; x < 608; x++) blocks.push([x, y])
  const plan = planFromBlocks(blocks, 12, 13)
  const r = new TileRenderer({ sourceFile, blocks, minzoom: 12, maxzoom: 13, seed: 7 })
  const W = TILE_PX + 2 * PAD_PX
  const C = 62 // the rose's clearance
  try {
    for (const zp of plan.zooms) {
      const spots = new Set<string>()
      for (const [tx, ty] of zp.render) {
        for (const [wx, wy] of r.compassSpots(zp.z, tx * TILE_PX - PAD_PX, ty * TILE_PX - PAD_PX, W)) {
          for (const [x, y] of [[wx - C, wy - C], [wx + C, wy - C], [wx - C, wy + C], [wx + C, wy + C]])
            assert.ok(zp.render.has(Math.floor(x / TILE_PX), Math.floor(y / TILE_PX)), `z${zp.z} rose at ${wx},${wy} is cut off`)
          spots.add(`${wx},${wy}`)
        }
      }
      assert.ok(spots.size > 0, `no compass rose at z${zp.z}`)
      // ...and the tile under one is drawn with it: open sea has no dark ink.
      const [wx, wy] = [...spots][0].split(',').map(Number)
      const tx = Math.floor(wx / TILE_PX), ty = Math.floor(wy / TILE_PX)
      const px = pixels(r, zp.z, tx, ty)
      const cx = wx - (tx * TILE_PX - PAD_PX), cy = wy - (ty * TILE_PX - PAD_PX)
      let ink = 0
      for (let y = cy - 30; y <= cy + 30; y++) for (let x = cx - 30; x <= cx + 30; x++) if (px[(Math.round(y) * W + Math.round(x)) * 4] < 110) ink++
      assert.ok(ink > 100, `z${zp.z}: only ${ink} ink pixels where a rose should be`)
    }
  } finally {
    r.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the water check sees a coastline between its vertices, and not an artificial edge', () => {
  // A square: its left edge (0,0)→(0,10) is coastline, the rest artificial (a tile edge).
  const ring = (coast: number[]): Ring => ({
    x: Float64Array.from([0, 0, 10, 10]),
    y: Float64Array.from([0, 10, 10, 0]),
    coast: Uint8Array.from(coast),
    tier: 2,
    minX: 0,
    minY: 0,
    maxX: 10,
    maxY: 10
  })
  const rings = [ring([1, 0, 0, 0])]
  // A 2 px box over the middle of the coast edge: no vertex inside it.
  assert.equal(coastInBox(rings, -1, 4, 1, 6), false)
  assert.equal(coastCrossesBox(rings, -1, 4, 1, 6), true)
  // Clear of it, and over the artificial edge (0,10)→(10,10) only.
  assert.equal(coastCrossesBox(rings, 2, 4, 4, 6), false)
  assert.equal(coastCrossesBox(rings, 4, 9, 6, 11), false)
  // A box the edge only touches counts.
  assert.equal(coastCrossesBox(rings, 0, 4, 2, 6), true)
})
