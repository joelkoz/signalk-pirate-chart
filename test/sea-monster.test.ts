import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { MBTiles } from '../src/mbtiles'
import { TILE_PX } from '../src/render/constants'
import { planFromTiles, tileXToLon, tileYToLat, type Block } from '../src/shared/grid'
import {
  MONSTER,
  MONSTER_ART,
  MONSTER_KINDS,
  monsterFiles,
  lookPoses,
  paceMarginMs,
  LivePacer,
  type Wait,
  facingOf,
  facingNow,
  POSE_CUT,
  cssToLonLat,
  boundsOverlap,
  wrapLon,
  lonLatToMerc,
  formatPoints,
  lonLatToCss,
  nextDelayMs,
  parsePoints,
  phaseAt,
  pickKind,
  pickLook,
  pointAt,
  randomPath,
  headingAt,
  type Path,
  samplePath,
  screenToImage,
  viewShiftPx,
  waterQuery,
  WATER_MAX_POINTS,
  type Pt
} from '../src/shared/sea-monster'
import { WaterProbe } from '../src/water'
import { screenSize } from '../src/shared/compass'

const FIXTURE = join(__dirname, '..', '..', 'test', 'fixtures', 'big-pine-z12.mbtiles')

/** A seeded generator, so the random tests are repeatable. */
function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

test('it surfaces every 30 to 90 seconds', () => {
  assert.equal(nextDelayMs(() => 0), 30_000)
  assert.equal(nextDelayMs(() => 0.5), 60_000)
  assert.ok(nextDelayMs(() => 0.999999) <= 90_000)
})

test('each of the four monsters is picked, about equally often', () => {
  const rand = rng(7)
  const count = new Map<string, number>()
  for (let i = 0; i < 4000; i++) {
    const k = pickKind(rand)
    count.set(k, (count.get(k) ?? 0) + 1)
  }
  assert.deepEqual([...count.keys()].sort(), [...MONSTER_KINDS].sort())
  for (const [k, n] of count) assert.ok(n > 800 && n < 1200, `${k}: ${n}`)
  assert.equal(pickKind(() => 0.999999), MONSTER_KINDS[MONSTER_KINDS.length - 1])
})

const MONSTERS_DIR = join(__dirname, '..', '..', 'assets', 'monsters')

/** Width and height of a WebP file (VP8X, VP8L or VP8 header). */
function webpSize(buf: Buffer): [number, number] {
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF')
  assert.equal(buf.toString('ascii', 8, 12), 'WEBP')
  const chunk = buf.toString('ascii', 12, 16)
  if (chunk === 'VP8X') return [buf.readUIntLE(24, 3) + 1, buf.readUIntLE(27, 3) + 1]
  if (chunk === 'VP8L') {
    const b = buf.readUInt32LE(21)
    return [(b & 0x3fff) + 1, ((b >> 14) & 0x3fff) + 1]
  }
  return [buf.readUInt16LE(26) & 0x3fff, buf.readUInt16LE(28) & 0x3fff]
}

test('every monster picture in the catalog is a WebP of its stated size, and every file is in the catalog', () => {
  const files = monsterFiles()
  assert.deepEqual(readdirSync(MONSTERS_DIR).filter((f) => f.endsWith('.webp')).map((f) => f.replace(/\.webp$/, '')).sort(), [...files].sort())
  for (const kind of MONSTER_KINDS) {
    assert.ok(MONSTER_ART[kind].looks.length > 0, kind)
    for (const look of MONSTER_ART[kind].looks)
      for (const p of lookPoses(look)) {
        const buf = readFileSync(join(MONSTERS_DIR, `${p.file}.webp`))
        assert.deepEqual(webpSize(buf), [p.width, p.height], p.file)
        assert.ok(p.waterline > p.height / 2 && p.waterline < p.height, `${p.file}: the water line is in the lower half`)
        assert.ok(p.bodyX > 0 && p.bodyX < p.width, `${p.file}: the body is inside the picture`)
        assert.ok(buf.length < 120_000, `${p.file}: ${buf.length} bytes`)
      }
  }
})

test('a look is picked from its kind, e.g. the kraken with its bottle or its hat', () => {
  const rand = rng(3)
  const seen = new Set<string>()
  for (let i = 0; i < 200; i++) seen.add(pickLook(rand, 'kraken').rest.file)
  assert.deepEqual([...seen].sort(), MONSTER_ART.kraken.looks.map((l) => l.rest.file).sort())
})

test('it rises in its surfacing pose and holds it a moment once up, then turns to swim', () => {
  assert.equal(phaseAt(0).appear, 1)
  assert.equal(phaseAt(0.2).appear, 1)
  assert.equal(phaseAt(0.5).appear, 0)
  for (let t = 0; t <= 1; t += 0.01) if (phaseAt(t).rise < 1 && t < 0.5) assert.equal(phaseAt(t).appear, 1, `still rising at t=${t.toFixed(2)}`)
  // The shark comes fins first, swims low, then lunges, the serpent roaring, the whale back first, the kraken arms first.
  assert.equal(MONSTER_ART.shark.looks[0].appear?.file, 'shark-appear')
  assert.equal(MONSTER_ART.shark.looks[0].burst?.file, 'shark-low')
  assert.equal(MONSTER_ART.shark.looks[0].rest.file, 'shark-lunge')
  assert.equal(MONSTER_ART.serpent.looks[0].appear?.file, 'serpent-roar')
  assert.equal(MONSTER_ART.whale.looks[0].appear?.file, 'whale-appear')
  for (const look of MONSTER_ART.kraken.looks) assert.equal(look.appear?.file, 'kraken-dive')
})

test('the shark holds its fins once up, swims low, then lunges; the pre-dive pose comes right before the dive', () => {
  assert.equal(phaseAt(0.2).appear, 1, 'fins still up, a while after it has risen')
  assert.equal(phaseAt(0.2).burst, 0)
  assert.equal(phaseAt(0.32).burst, 1)
  assert.equal(phaseAt(0.32).appear, 0)
  assert.equal(phaseAt(0.5).burst, 0)
  assert.equal(phaseAt(0.72).predive, 1)
  assert.equal(phaseAt(0.8).predive, 0)
  for (let t = 0; t <= 1; t += 0.005) {
    const p = phaseAt(t)
    assert.ok(p.appear + p.burst + p.predive + p.sink <= 1 + 1e-9, `poses never overlap (t=${t.toFixed(3)})`)
    if (p.burst > 0 || p.predive > 0) assert.equal(p.rise, 1, `burst and pre-dive only while fully up (t=${t.toFixed(3)})`)
  }
  assert.equal(MONSTER_ART.shark.looks[0].predive?.file, 'shark-turn')
  assert.equal(MONSTER_ART.whale.looks[0].predive?.file, 'whale-turn')
})

test('live frames are paced a little past the granted interval, so the host never refuses one as early', () => {
  assert.ok(paceMarginMs(66) >= 3 && paceMarginMs(66) <= 8)
  assert.ok(paceMarginMs(200) > paceMarginMs(66))
})

test('a surfacing keeps one facing from start to end, even on a curve that swings past north or south', () => {
  assert.equal(facingOf([[0, 0], [50, 40], [100, 0]]), 1)
  assert.equal(facingOf([[100, 0], [50, 40], [0, 0]]), -1)
  // This curve heads east, then back west, and ends a little east of its start.
  const swing: Path = [[0, 0], [100, 50], [10, 100]]
  assert.ok(Math.cos(headingAt(swing, 0.1)) > 0 && Math.cos(headingAt(swing, 0.9)) < 0)
  assert.equal(facingOf(swing), 1)
})

test('poses change in a quick cut, never a slow blend that shows two half-clear monsters', () => {
  for (const at of [0.27, 0.38, 0.66, 0.76]) {
    const before = phaseAt(at - POSE_CUT), after = phaseAt(at + POSE_CUT)
    const changed = (['appear', 'burst', 'predive', 'sink'] as const).reduce((n, k) => n + Math.abs(after[k] - before[k]), 0)
    assert.ok(changed >= 1, `a pose changes fully within ${POSE_CUT * 2} around t=${at}`)
  }
  assert.ok(POSE_CUT * MONSTER.durationMs <= 150, 'a cut takes under about two frames')
})

test('every monster dives before it sinks: the diving pose takes over while still up', () => {
  for (const kind of MONSTER_KINDS) for (const look of MONSTER_ART[kind].looks) assert.ok(look.sink, `${kind} has a diving pose`)
  assert.equal(phaseAt(0.5).sink, 0)
  assert.equal(phaseAt(0.85).sink, 1)
  for (let t = 0; t <= 1; t += 0.01) {
    const p = phaseAt(t)
    assert.ok(p.appear === 0 || p.sink === 0, `surfacing and diving never overlap (t=${t.toFixed(2)})`)
    if (p.sink > 0 && p.sink < 1) assert.equal(p.rise, 1, `it turns to dive while fully up (t=${t.toFixed(2)})`)
  }
})

test('a surfacing rises, swims and sinks, with a ripple where it surfaces and where it sinks', () => {
  const start = phaseAt(0), mid = phaseAt(0.5), end = phaseAt(1)
  assert.equal(start.rise, 0)
  assert.equal(mid.rise, 1)
  assert.equal(end.rise, 0)
  assert.ok(start.s < mid.s && mid.s < end.s)
  assert.deepEqual(start.ripples, [{ at: 0, p: 0 }])
  assert.deepEqual(mid.ripples, [])
  assert.deepEqual(end.ripples, [{ at: 1, p: 1 }])
  for (let t = 0; t <= 1; t += 0.01) {
    const p = phaseAt(t)
    assert.ok(p.rise >= 0 && p.rise <= 1 && p.s >= 0 && p.s <= 1)
  }
})

test('random paths bend, keep their length and stay inside the view with a margin', () => {
  const rand = rng(42)
  const [w, h] = [1200, 800]
  for (let i = 0; i < 200; i++) {
    const path = randomPath(rand, w, h)!
    assert.ok(path)
    const [a, , b] = path
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    assert.ok(len >= MONSTER.minPathPx - 1e-6 && len <= MONSTER.maxPathPx + 1e-6, `length ${len}`)
    // The whole curve keeps the margin, not only its ends.
    for (let s = 0; s <= 1; s += 0.05) {
      const [x, y] = pointAt(path, s)
      assert.ok(x >= MONSTER.marginPx - 1e-6 && x <= w - MONSTER.marginPx + 1e-6 && y >= MONSTER.marginPx - 1e-6 && y <= h - MONSTER.marginPx + 1e-6, `${x},${y}`)
    }
    // The middle of the curve is off the straight line: it bends.
    const [mx, my] = pointAt(path, 0.5)
    const off = Math.abs((b[0] - a[0]) * (a[1] - my) - (a[0] - mx) * (b[1] - a[1])) / len
    assert.ok(off > 0.05 * len, `bend ${off}`)
  }
  assert.equal(randomPath(rand, 200, 150), null)
  // A narrow portrait screen still takes a path, running up or down it
  // (only steep headings fit, so now and then a try finds none: a surfacing
  // tries several).
  let found = 0
  for (let i = 0; i < 50; i++) {
    const path = randomPath(rand, 280, 600)
    if (!path) continue
    found++
    for (let s = 0; s <= 1; s += 0.05) {
      const [x, y] = pointAt(path, s)
      assert.ok(x >= MONSTER.marginPx - 1e-6 && x <= 280 - MONSTER.marginPx + 1e-6 && y >= MONSTER.marginPx - 1e-6 && y <= 600 - MONSTER.marginPx + 1e-6, `${x},${y}`)
    }
  }
  assert.ok(found >= 40, `${found} of 50 tries on 280×600 found a path`)
  const pts = samplePath(randomPath(rand, w, h)!)
  assert.equal(pts.length, MONSTER.samples)
})

/**
 * A host as Freeboard-SK builds its overlay request: the north-up box around
 * the rotated screen, padded by 10 % a side or the 5° corner swing
 * (OVERLAY_MARGIN, OVERLAY_ROTATION_THRESHOLD in freeboard-sk
 * src/app/modules/map/ol/lib/plugin-overlay/overlay-geometry.ts), and where
 * a point of its image shows on screen once it turns the image with the map,
 * as OpenLayers maps coordinates to pixels.
 */
function fakeHost(w: number, h: number, rotation: number, res = 20, pixelRatio = 2) {
  const cx = -9_000_000, cy = 2_800_000
  const cos = Math.cos(rotation), sin = Math.sin(rotation)
  const bw = Math.abs(w * cos) + Math.abs(h * sin), bh = Math.abs(w * sin) + Math.abs(h * cos)
  const swing = 0.5 * Math.hypot(bw, bh) * Math.sin((5 * Math.PI) / 180)
  const px = Math.max(0.1 * bw, swing), py = Math.max(0.1 * bh, swing)
  const extent: [number, number, number, number] = [cx - (bw / 2 + px) * res, cy - (bh / 2 + py) * res, cx + (bw / 2 + px) * res, cy + (bh / 2 + py) * res]
  const req = { extent, resolution: res / pixelRatio, pixelRatio, rotation }
  /** Image CSS px → screen CSS px. */
  const toScreen = ([ix, iy]: Pt): Pt => {
    // Map metres from the view's centre (y up), turned back by the rotation into screen axes.
    const mx = extent[0] + ix * res - cx, my = extent[3] - iy * res - cy
    const sx = (mx * cos + my * sin) / res, sy = (-mx * sin + my * cos) / res
    return [w / 2 + sx, h / 2 - sy]
  }
  return { req, toScreen }
}

test('on a rotated map, a path picked on screen stays on screen once the host turns the image', () => {
  const rand = rng(7)
  for (const [w, h] of [[1280, 800], [800, 1280]]) {
    for (const d of [0, 30, 90, 160, 200, 300]) {
      const { req, toScreen } = fakeHost(w, h, (d * Math.PI) / 180)
      const screen = screenSize(req, w / h)
      for (let i = 0; i < 20; i++) {
        const path = randomPath(rand, screen.w, screen.h)!
        for (const p of samplePath(path)) {
          const [x, y] = toScreen(screenToImage(req, screen, p))
          assert.ok(Math.abs(x - p[0]) < 1 && Math.abs(y - p[1]) < 1, `${w}×${h} at ${d}°: ${p} came back as ${[x, y]}`)
          // The ends keep the margin; the bend bows the middle out by less than it.
          assert.ok(x > 0 && x < w && y > 0 && y < h, `${w}×${h} at ${d}°: ${[x, y]} is off screen`)
        }
      }
    }
  }
})

test('on a map turned upside down, the monster faces the way it swims on screen, not in the image', () => {
  const { req } = fakeHost(1280, 800, Math.PI)
  const screen = { w: 1280, h: 800 }
  // Swims right across the screen …
  const onScreen: Path = [[400, 400], [640, 300], [880, 400]]
  assert.equal(facingOf(onScreen), 1)
  // … which in the north-up image runs west.
  const inImage = onScreen.map((p) => screenToImage(req, screen, p)) as Path
  assert.equal(facingOf(inImage), -1)
})

test('image px and lon/lat convert both ways through the request box', () => {
  // A 1000 x 500 CSS px view at pixel ratio 2 around the Florida Keys.
  const box = { extent: [-9_000_000, 2_800_000, -8_980_000, 2_810_000] as [number, number, number, number], resolution: 10, pixelRatio: 2 }
  for (const p of [[0, 0], [500, 250], [1000, 500], [123.4, 456.7]] as Pt[]) {
    const back = lonLatToCss(box, cssToLonLat(box, p))
    assert.ok(Math.abs(back[0] - p[0]) < 1e-6 && Math.abs(back[1] - p[1]) < 1e-6, `${p} → ${back}`)
  }
  const [lon, lat] = cssToLonLat(box, [0, 0])
  assert.ok(lon < -80 && lon > -81.2 && lat > 24 && lat < 26)
})

test('the water check takes the chart zoom nearest the view, and the clearance at that zoom', () => {
  const c = MONSTER.clearancePx
  assert.deepEqual(waterQuery(12, 9, 13), { z: 12, r: c })
  assert.deepEqual(waterQuery(13.6, 9, 13), { z: 13, r: Math.round(c * 2 ** -0.6) })
  assert.deepEqual(waterQuery(10, 11, 13), { z: 11, r: Math.round(c * 2) })
  // Too far below the chart's zooms: the clearance would pass WATER_MAX_RADIUS.
  assert.equal(waterQuery(9.5, 11, 13), null)
  assert.equal(waterQuery(5, 11, 13), null)
})

test('water check points round-trip, and bad lists are refused', () => {
  const pts: Pt[] = [[-81.36, 24.67], [5.3, 53.2]]
  assert.deepEqual(parsePoints(formatPoints(pts)), pts)
  assert.deepEqual(parsePoints('12,0;0,0'), [[12, 0], [0, 0]])
  for (const bad of ['', '1', '1,2,3', 'a,b', '12,', ',12', ' ,1', '1,2;3,', '200,1', '1,89', Array(WATER_MAX_POINTS + 1).fill('1,1').join(';')]) assert.equal(parsePoints(bad), null, bad)
})

test('an empty source is open sea inside the chart, and nothing outside it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pirate-test-'))
  const file = join(dir, 'source.mbtiles')
  new MBTiles(file).close()
  const blocks: Block[] = [[600, 800], [601, 800], [600, 801], [601, 801]] // at snapZoom 12
  const probe = new WaterProbe(file, { blocks, minzoom: 12, maxzoom: 12 })
  try {
    const mid: Pt = [tileXToLon(601, 12), tileYToLat(801, 12)]
    assert.ok(probe.isOpen(12, mid, 30))
    // Too close to the chart's edge for the clearance, or outside it.
    assert.ok(!probe.isOpen(12, [tileXToLon(600.05, 12), tileYToLat(801, 12)], 30))
    assert.ok(!probe.isOpen(12, [tileXToLon(605, 12), tileYToLat(801, 12)], 30))
    // Not one of the chart's zooms.
    assert.ok(!probe.isOpen(13, mid, 30))
  } finally {
    probe.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('on a real chart, land and the shore are not open water, and open sea is', () => {
  const db = new DatabaseSync(FIXTURE, { readOnly: true })
  const meta = JSON.parse((db.prepare("SELECT value FROM metadata WHERE name = 'plan'").get() as { value: string }).value)
  db.close()
  const plan = planFromTiles(meta.tiles, meta.minzoom, meta.maxzoom)
  const probe = new WaterProbe(FIXTURE, plan)
  try {
    const { x0, y0, x1, y1 } = plan.zooms[0].render.bbox
    let open = 0, closed = 0
    for (let y = y0 * TILE_PX; y <= (y1 + 1) * TILE_PX; y += 8)
      for (let x = x0 * TILE_PX; x <= (x1 + 1) * TILE_PX; x += 8) {
        if (probe.isOpen(12, [tileXToLon(x / TILE_PX, 12), tileYToLat(y / TILE_PX, 12)], 4)) open++
        else closed++
      }
    // Big Pine Key: both islands and open water in view.
    assert.ok(open > 0, 'some open water')
    assert.ok(closed > open / 10, 'some land or shore')
  } finally {
    probe.close()
  }
})

test('after a refusal: one quick retry, then the granted interval, then a wait for the view', () => {
  const p = new LivePacer(() => 66)
  assert.equal(p.next('accepted', 1000), 66 + paceMarginMs(66))
  assert.equal(p.next('throttled', 1080), MONSTER.retryMs)
  assert.ok((p.next('throttled', 1090) as number) >= 66)
  assert.equal(p.next('throttled', 1160), 'settle')
  // A settle starts the count again, and a frame taken resets it.
  assert.equal(p.next('throttled', 1500), MONSTER.retryMs)
  p.next('accepted', 1510)
  assert.equal(p.next('throttled', 1600), MONSTER.retryMs)
  // Not a throttle (e.g. not shown): the interval, no quick retry.
  assert.equal(p.next('refused', 1700), 66)
})

test('a host gliding after the vessel 90% of the time sees a few dozen refused frames per surfacing, not hundreds', () => {
  // Freeboard-SK following the vessel: one position update a second, the
  // view gliding for 90% of it, live frames refused while it moves and
  // sooner than the interval after the last one taken; map.view on settling.
  const live = 66
  const glideEnd = (t: number): number => {
    let e = Math.floor(t / 1000) * 1000 + 900
    if (e <= t) e += 1000
    return e
  }
  const moving = (t: number): boolean => t % 1000 < 900
  const p = new LivePacer(() => live)
  let t = 0
  let lastTaken = -Infinity
  let taken = 0
  let refused = 0
  let wait: Wait = 0
  for (;;) {
    t = wait === 'settle' ? Math.min(glideEnd(t), t + MONSTER.settleMaxMs) : t + wait
    if (t >= MONSTER.durationMs) break
    const ok = !moving(t) && t - lastTaken >= live
    if (ok) {
      lastTaken = t
      taken++
    } else refused++
    wait = p.next(ok ? 'accepted' : 'throttled', t)
  }
  // An 8 ms retry until accepted would send about a thousand here.
  assert.ok(refused <= 40, `refused ${refused}`)
  // ...and it still gets the frames the still moments allow.
  assert.ok(taken >= 9, `taken ${taken}`)
})

test('across the antimeridian: points wrap for the server, the path stays continuous, and it draws in the image', () => {
  assert.equal(wrapLon(181), -179)
  assert.equal(wrapLon(-181), 179)
  assert.equal(wrapLon(45), 45)
  // A request centred on 179.9°, its padded extent running past 180°.
  const [cx, cy] = lonLatToMerc([179.9, -17])
  const half = 2000 * 1024
  const box = { extent: [cx - half, cy - half, cx + half, cy + half] as [number, number, number, number], resolution: 2000, pixelRatio: 1 }
  const east = cssToLonLat(box, [1100, 1024]) // about 1.4° east of the centre
  assert.ok(east[0] > 180, 'continuous past 180')
  // The server is sent it wrapped, and takes it.
  const sent = parsePoints(formatPoints([east]))!
  assert.ok(sent[0][0] > -180 && sent[0][0] < -178, String(sent[0][0]))
  // A point at -179.95° is drawn just east of the centre, not a world away.
  const [x] = lonLatToCss(box, [-179.95, -17])
  assert.ok(x > 1024 && x < 2048, `x ${x}`)
})

test('chart and view boxes overlap also when one crosses the antimeridian', () => {
  const view: [number, number, number, number] = [178, -18, -178, -16] // west > east
  assert.ok(boundsOverlap([179, -17.5, 180, -16.5], view))
  assert.ok(boundsOverlap([-180, -17.5, -179, -16.5], view))
  assert.ok(!boundsOverlap([10, -17.5, 20, -16.5], view))
  assert.ok(!boundsOverlap([179, 10, 180, 11], view))
  assert.ok(boundsOverlap([-80.5, 25, -80, 26], [-81, 24, -79, 27]))
  assert.ok(boundsOverlap([170, -20, -170, -10], view))
})

test('a head-up turn that turns the path around on screen turns the monster, a small one does not', () => {
  const east: Path = [[0, 0], [50, -20], [100, 0]]
  assert.equal(facingNow(1, east, 0), 1)
  assert.equal(facingNow(1, east, Math.PI * 0.4), 1) // 72°: still not backwards enough
  assert.equal(facingNow(1, east, Math.PI), -1) // upside down: it swims left on screen
  // Near the vertical it keeps its facing either way.
  const north: Path = [[0, 100], [5, 50], [0, 0]]
  assert.equal(facingNow(1, north, 0.2), 1)
  assert.equal(facingNow(-1, north, -0.2), -1)
})

test('a view shift is how far any screen point can have moved: pan plus turn, by its size', () => {
  const screen = { w: 800, h: 600 } // corners 500 px from the centre
  const at = (x: number, y: number, rotation = 0) => ({ center: [x, y] as Pt, rotation })
  const near = (got: number, want: number) => assert.ok(Math.abs(got - want) < 1e-6, `${got}, not ${want}`)
  // 20 m per CSS px: 60 m east and 80 m south is 5 px.
  near(viewShiftPx(at(0, 0), at(60, -80), screen, 20), 5)
  // A turn swings the corner along its chord, the short way round, either way.
  const deg = Math.PI / 180
  near(viewShiftPx(at(0, 0), at(0, 0, 60 * deg), screen, 20), 500)
  near(viewShiftPx(at(0, 0, 359 * deg), at(0, 0, 1 * deg), screen, 20), viewShiftPx(at(0, 0, 2 * deg), at(0, 0), screen, 20))
  // Across the antimeridian a small pan stays small.
  const world = 2 * Math.PI * 6378137
  near(viewShiftPx(at(world / 2 - 10, 0), at(-world / 2 + 10, 0), screen, 20), 1)
  // A jitter while following keeps a plan; a corner sweep of 5 degrees does not.
  assert.ok(viewShiftPx(at(0, 0), at(200, 0, 1 * deg), screen, 20) < MONSTER.planShiftPx)
  assert.ok(viewShiftPx(at(0, 0), at(0, 0, 5 * deg), screen, 20) > MONSTER.planShiftPx)
})

test('after a pan inside the margin, a screen point lands where the view is now, not where it was', () => {
  // A 1000 x 500 CSS px image at pixel ratio 2, north up.
  const req = { extent: [-9_000_000, 2_800_000, -8_980_000, 2_810_000] as [number, number, number, number], resolution: 10, pixelRatio: 2, rotation: 0 }
  const screen = { w: 800, h: 400 }
  const mid: Pt = [(req.extent[0] + req.extent[2]) / 2, (req.extent[1] + req.extent[3]) / 2]
  // The view moved 1800 m east and 600 m north: 90 and 30 CSS px.
  const moved: Pt = [mid[0] + 1800, mid[1] + 600]
  const [x0, y0] = screenToImage(req, screen, [100, 100])
  const [x1, y1] = screenToImage(req, screen, [100, 100], moved)
  assert.ok(Math.abs(x1 - x0 - 90) < 1e-9 && Math.abs(y1 - y0 + 30) < 1e-9, `${[x1 - x0, y1 - y0]}`)
  // Without a move, the same as no centre; across the antimeridian, the short way round.
  assert.deepEqual(screenToImage(req, screen, [100, 100], mid), [x0, y0])
  const world = 2 * Math.PI * 6378137
  const [xw] = screenToImage(req, screen, [100, 100], [moved[0] + world, moved[1]])
  assert.ok(Math.abs(xw - x1) < 1e-6)
})
