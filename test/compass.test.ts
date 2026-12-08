import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { clearAspect, COMPASS, HOST_PAD, PIRATE_ART, piratePosition, pirateSize, ROSE_ART, rosePosition, screenSize, type CompassView } from '../src/shared/compass'

/**
 * A host as Freeboard-SK builds its overlay request: the box around the
 * rotated screen (as OpenLayers' View.calculateExtent gives it), padded by
 * 10 % a side or the 5° corner swing, drawn at `pixelRatio`.
 */
function hostRequest(w: number, h: number, rotation: number, res = 20, pixelRatio = 2, cx = 500_000, cy = 6_800_000): CompassView {
  const cos = Math.cos(rotation), sin = Math.sin(rotation)
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const dx = (sx * w * res) / 2, dy = (sy * h * res) / 2
    return [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos]
  })
  const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1])
  const bw = Math.max(...xs) - Math.min(...xs), bh = Math.max(...ys) - Math.min(...ys)
  const swing = 0.5 * Math.hypot(bw, bh) * Math.sin(HOST_PAD.swingRad)
  const px = Math.max(HOST_PAD.share * bw, swing), py = Math.max(HOST_PAD.share * bh, swing)
  const extent: [number, number, number, number] = [cx - bw / 2 - px, cy - bh / 2 - py, cx + bw / 2 + px, cy + bh / 2 + py]
  return { extent, resolution: res / pixelRatio, pixelRatio, rotation }
}

/**
 * Where a screen point (CSS px from the top left) lands in the north-up image
 * (CSS px), as OpenLayers maps pixels to coordinates: offset from the centre,
 * y flipped, turned by the rotation.
 */
function screenToImage(v: CompassView, w: number, h: number, [sx, sy]: [number, number]): [number, number] {
  const css = v.resolution * v.pixelRatio
  const dx = (sx - w / 2) * css, dy = -(sy - h / 2) * css
  const cos = Math.cos(v.rotation), sin = Math.sin(v.rotation)
  const cx = (v.extent[0] + v.extent[2]) / 2, cy = (v.extent[1] + v.extent[3]) / 2
  const mx = cx + dx * cos - dy * sin, my = cy + dx * sin + dy * cos
  return [(mx - v.extent[0]) / css, (v.extent[3] - my) / css]
}

const SCREENS: [number, number][] = [[1280, 800], [1920, 1080], [800, 1280], [1024, 600]]
const deg = (d: number): number => (d * Math.PI) / 180

test('screen size: read back from the padded box at any clear angle', () => {
  for (const [w, h] of SCREENS) {
    for (const d of [0, 10, 25, 33, 57, 70, 90, 160, 180, 200, 300, -20]) {
      const v = hostRequest(w, h, deg(d))
      assert.ok(clearAspect(v.rotation), `${d}° counts as clear`)
      const s = screenSize(v)
      assert.ok(Math.abs(s.w - w) < 1 && Math.abs(s.h - h) < 1, `${w}×${h} at ${d}°: got ${s.w.toFixed(1)}×${s.h.toFixed(1)}`)
    }
  }
})

test('screen size: near 45° the split comes from the last clear aspect', () => {
  for (const [w, h] of SCREENS) {
    for (const d of [40, 45, 50, 135, 225]) {
      const v = hostRequest(w, h, deg(d))
      assert.ok(!clearAspect(v.rotation))
      const s = screenSize(v, w / h)
      assert.ok(Math.abs(s.w - w) < 2 && Math.abs(s.h - h) < 2, `${w}×${h} at ${d}°: got ${s.w.toFixed(1)}×${s.h.toFixed(1)}`)
    }
  }
})

test('rose: centred on its screen corner, whatever the rotation', () => {
  for (const [w, h] of SCREENS) {
    for (const d of [0, 15, 45, 90, 120, 180, 270, 333]) {
      const v = hostRequest(w, h, deg(d))
      const want = screenToImage(v, w, h, [COMPASS.insetX, h - COMPASS.insetY])
      const got = rosePosition(v, screenSize(v, w / h))
      assert.ok(Math.hypot(got[0] - want[0], got[1] - want[1]) < 2, `${w}×${h} at ${d}°: ${got.map(Math.round)} vs ${want.map(Math.round)}`)
    }
  }
})

test('rose: north up, the bottom-left corner is at the image bottom left, inside the padding', () => {
  const v = hostRequest(1280, 800, 0)
  const [x, y] = rosePosition(v, screenSize(v))
  // 10 % padding: the screen starts 128 px / 80 px into the image.
  assert.ok(Math.abs(x - (128 + COMPASS.insetX)) < 1)
  assert.ok(Math.abs(y - (80 + 800 - COMPASS.insetY)) < 1)
})

test('rose: never off the image, even on a tiny screen', () => {
  const v = hostRequest(120, 90, deg(30))
  const css = v.resolution * v.pixelRatio
  const ex = (v.extent[2] - v.extent[0]) / css, ey = (v.extent[3] - v.extent[1]) / css
  const [x, y] = rosePosition(v, screenSize(v))
  assert.ok(x >= 0 && x <= ex && y >= 0 && y <= ey)
})

test('pirate: straight above the rose on screen, cutlass on the rope, and upright, whatever the rotation', () => {
  const [w, h] = [1280, 800]
  const up = COMPASS.radius * (1 - COMPASS.pirateOverlap) + pirateSize().h / 2
  for (const d of [0, 20, 90, 135, 200, 300]) {
    const v = hostRequest(w, h, deg(d))
    const p = piratePosition(v, rosePosition(v, screenSize(v, w / h)))
    const base: [number, number] = [COMPASS.insetX, h - COMPASS.insetY - up]
    const want = screenToImage(v, w, h, base)
    assert.ok(Math.hypot(p.x - want[0], p.y - want[1]) < 2, `${d}°: at ${[p.x, p.y].map(Math.round)}, want ${want.map(Math.round)}`)
    // Screen-up in the image must be where the canvas rotation sends (0, -1).
    const above = screenToImage(v, w, h, [base[0], base[1] - 10])
    const dir = [(above[0] - want[0]) / 10, (above[1] - want[1]) / 10]
    assert.ok(Math.abs(dir[0] - Math.sin(p.angle)) < 1e-6 && Math.abs(dir[1] + Math.cos(p.angle)) < 1e-6, `${d}°: upright`)
  }
})

/** Width and height of an extended (VP8X) WebP with alpha. */
function webpSize(file: string): [number, number] {
  const b = readFileSync(join(__dirname, '..', '..', 'assets', file))
  assert.equal(b.toString('ascii', 0, 4), 'RIFF')
  assert.equal(b.toString('ascii', 8, 16), 'WEBPVP8X', `${file}: extended WebP (with alpha)`)
  assert.ok(b[20] & 0x10, `${file}: has an alpha channel`)
  return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)]
}

test('the compass pictures are WebPs with alpha, of the sizes the catalog states', () => {
  assert.deepEqual(webpSize(ROSE_ART.file), [ROSE_ART.size, ROSE_ART.size])
  assert.ok(ROSE_ART.ringPx < ROSE_ART.size / 2, 'the ring fits inside the picture')
  assert.deepEqual(webpSize(PIRATE_ART.file), [PIRATE_ART.width, PIRATE_ART.height])
})
