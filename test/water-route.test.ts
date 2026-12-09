// GET /api/chartsets/:id/water, through answerWater: every input checked, and
// the tiles a check would read counted, before any source tile is opened.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MBTiles } from '../src/mbtiles'
import { tileXToLon, tileYToLat, type Block } from '../src/shared/grid'
import { formatPoints, MONSTER, samplePath, WATER_MAX_POINTS, WATER_MAX_RADIUS, WATER_MAX_TILES, waterTiles, type Path, type Pt } from '../src/shared/sea-monster'
import { answerWater, WaterProbe } from '../src/water'

const ready = { hasChart: true, state: 'ready' as const, minzoom: 12, maxzoom: 12 }
const mid: Pt = [tileXToLon(601, 12), tileYToLat(801, 12)]
const q = (pts: Pt[], z: unknown = 12, r: unknown = 30) => ({ z: String(z), r: String(r), pts: formatPoints(pts) })

/** A probe that must not be opened. */
const never = (): WaterProbe => assert.fail('the source tiles were opened')

test('404 before the chart is finished, without opening anything', () => {
  for (const cs of [undefined, { ...ready, hasChart: false }, { ...ready, state: 'rendering' as const }, { ...ready, state: 'error' as const }]) {
    assert.equal(answerWater(cs, q([mid]), never).status, 404)
  }
})

test('400 for a bad zoom, clearance or point list, without opening anything', () => {
  const bad = [
    q([mid], 13),
    q([mid], 12.5),
    q([mid], 'x'),
    q([mid], 12, 0),
    q([mid], 12, WATER_MAX_RADIUS + 1),
    q([mid], 12, 1.5),
    { z: '12', r: '30', pts: '1,2,3' },
    { z: '12', r: '30' },
    { z: '12', r: '30', pts: ['1,2'] },
    q(Array(WATER_MAX_POINTS + 1).fill(mid))
  ]
  for (const query of bad) assert.equal(answerWater(ready, query, never).status, 400, JSON.stringify(query))
})

test('400 for a check that would read more than WATER_MAX_TILES tiles, without opening anything', () => {
  // Points a tile apart, each needing its own tiles.
  const pts: Pt[] = Array.from({ length: WATER_MAX_POINTS }, (_, i) => [tileXToLon(600 + (i % 7) * 2, 12), tileYToLat(800 + Math.floor(i / 7) * 2, 12)])
  assert.ok(waterTiles(12, pts, WATER_MAX_RADIUS).size > WATER_MAX_TILES)
  const a = answerWater(ready, q(pts, 12, WATER_MAX_RADIUS), never)
  assert.equal(a.status, 400)
  assert.match((a.body as { error: string }).error, /tiles/)
})

test('a check the runtime sends over one screen fits the tile cap', () => {
  // Six candidate paths spread over a 1920 x 1080 screen at the chart zoom.
  const px = (x: number, y: number): Pt => [tileXToLon(600 + x / 256, 12), tileYToLat(800 + y / 256, 12)]
  const paths: Path[] = Array.from({ length: MONSTER.candidates }, (_, i) => {
    const x = 100 + (i % 3) * 600
    const y = 100 + Math.floor(i / 3) * 600
    return [px(x, y), px(x + 130, y + 80), px(x + 260, y)]
  })
  const pts = paths.flatMap((p) => samplePath(p))
  assert.equal(pts.length, WATER_MAX_POINTS)
  const r = Math.round(MONSTER.clearancePx * Math.SQRT2) // the most inside the chart's zooms
  assert.ok(waterTiles(12, pts, r).size <= WATER_MAX_TILES, `${waterTiles(12, pts, r).size} tiles`)
})

test('404 when the chart has no source tiles', () => {
  assert.equal(answerWater(ready, q([mid]), () => undefined).status, 404)
})

test('answers which points are open water', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pirate-test-'))
  const file = join(dir, 'source.mbtiles')
  new MBTiles(file).close()
  const blocks: Block[] = [[600, 800], [601, 800], [600, 801], [601, 801]]
  const probe = new WaterProbe(file, { blocks, minzoom: 12, maxzoom: 12 })
  try {
    const outside: Pt = [tileXToLon(605, 12), tileYToLat(801, 12)]
    const a = answerWater(ready, q([mid, outside]), () => probe)
    assert.equal(a.status, 200)
    assert.deepEqual(a.body, { open: [true, false] })
  } finally {
    probe.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a clearance box past the world edge is not inside the chart', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pirate-test-'))
  const file = join(dir, 'source.mbtiles')
  new MBTiles(file).close()
  // (4096, 800) is off the eastern edge, but keyed like (0, 801): it must not count as drawn.
  const blocks: Block[] = [[4095, 800], [0, 801]]
  const probe = new WaterProbe(file, { blocks, minzoom: 12, maxzoom: 12 })
  try {
    const lat = tileYToLat(800.5, 12)
    assert.equal(probe.isOpen(12, [tileXToLon(4095.5, 12), lat], 10), true)
    assert.equal(probe.isOpen(12, [tileXToLon(4096, 12) - 1e-6, lat], 10), false)
  } finally {
    probe.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
