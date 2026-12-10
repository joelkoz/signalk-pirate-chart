import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { clearAspect, COMPASS, mercator, panMargin, PIRATE_ART, piratePosition, pirateSize, ROSE_ART, rosePosition, screenSize, turnInset, type CompassView, type Size } from '../src/shared/compass'

/**
 * Freeboard-SK's padding, hard-coded rather than read from HOST_PAD so that a
 * change on either side shows: OVERLAY_MARGIN and OVERLAY_ROTATION_THRESHOLD in
 * freeboard-sk src/app/modules/map/ol/lib/plugin-overlay/overlay-geometry.ts.
 */
const FSK_MARGIN = 0.1
const FSK_ROTATION_THRESHOLD = (5 * Math.PI) / 180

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
  const swing = 0.5 * Math.hypot(bw, bh) * Math.sin(FSK_ROTATION_THRESHOLD)
  const px = Math.max(FSK_MARGIN * bw, swing), py = Math.max(FSK_MARGIN * bh, swing)
  const extent: [number, number, number, number] = [cx - bw / 2 - px, cy - bh / 2 - py, cx + bw / 2 + px, cy + bh / 2 + py]
  return { extent, resolution: res / pixelRatio, pixelRatio, rotation }
}

/**
 * Where a screen point (CSS px from the top left) lands in the north-up image
 * (CSS px), as OpenLayers maps pixels to coordinates: offset from the view's
 * centre (by default the image's), y flipped, turned by the rotation.
 */
function screenToImage(v: CompassView, w: number, h: number, [sx, sy]: [number, number], center?: [number, number]): [number, number] {
  const css = v.resolution * v.pixelRatio
  const dx = (sx - w / 2) * css, dy = -(sy - h / 2) * css
  const cos = Math.cos(v.rotation), sin = Math.sin(v.rotation)
  const [cx, cy] = center ?? [(v.extent[0] + v.extent[2]) / 2, (v.extent[1] + v.extent[3]) / 2]
  const mx = cx + dx * cos - dy * sin, my = cy + dx * sin + dy * cos
  return [(mx - v.extent[0]) / css, (v.extent[3] - my) / css]
}

const SCREENS: [number, number][] = [[1280, 800], [1920, 1080], [800, 1280], [1024, 600]]
const deg = (d: number): number => (d * Math.PI) / 180

/** Where the rose's centre should be on screen: its corner, further in by `turnInset` on a rotated map. */
function roseOnScreen(w: number, h: number, rotation: number): [number, number] {
  const t: Size = rotation !== 0 ? turnInset({ w, h }) : { w: 0, h: 0 }
  return [COMPASS.insetX + t.w, h - COMPASS.insetY - t.h]
}

/** The screen point (CSS px) an image point lands on: the inverse of screenToImage, for the image's own centre. */
function imageToScreen(v: CompassView, w: number, h: number, [x, y]: [number, number]): [number, number] {
  const css = v.resolution * v.pixelRatio
  const ix = x - (v.extent[2] - v.extent[0]) / css / 2, iy = -(y - (v.extent[3] - v.extent[1]) / css / 2)
  const cos = Math.cos(v.rotation), sin = Math.sin(v.rotation)
  return [w / 2 + ix * cos + iy * sin, h / 2 + (ix * sin - iy * cos)]
}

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

test('rose: centred on its screen corner (in by the turn inset when rotated), whatever the rotation', () => {
  for (const [w, h] of SCREENS) {
    for (const d of [0, 15, 45, 90, 120, 180, 270, 333]) {
      const v = hostRequest(w, h, deg(d))
      const want = screenToImage(v, w, h, roseOnScreen(w, h, v.rotation))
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

test('rose: follows a view that moved inside the host margin (the map following the vessel)', () => {
  for (const [w, h] of SCREENS) {
    for (const d of [0, 30, 160]) {
      const v = hostRequest(w, h, deg(d))
      const res = v.resolution * v.pixelRatio
      // 8 % of the screen, east and north: inside the 10 % margin, so the host asks for no new image.
      const center: [number, number] = [500_000 + 0.08 * w * res, 6_800_000 + 0.05 * h * res]
      const want = screenToImage(v, w, h, roseOnScreen(w, h, v.rotation), center)
      const got = rosePosition(v, screenSize(v, w / h), COMPASS.radius, { center })
      assert.ok(Math.hypot(got[0] - want[0], got[1] - want[1]) < 2, `${w}×${h} at ${d}°: ${got.map(Math.round)} vs ${want.map(Math.round)}`)
    }
  }
})

test('rose: a view centre across the antimeridian is taken the short way round', () => {
  const half = Math.PI * 6378137
  const [w, h] = [1280, 800]
  const v = hostRequest(w, h, 0, 20, 2, half - 2000, 0)
  // The view moved 4 km east, past 180°: the host reports it at about -180°.
  const center: [number, number] = [-half + 2000, 0]
  const want = screenToImage(v, w, h, [COMPASS.insetX, h - COMPASS.insetY], [half + 2000, 0])
  const got = rosePosition(v, screenSize(v), COMPASS.radius, { center })
  assert.ok(Math.hypot(got[0] - want[0], got[1] - want[1]) < 2, `${got.map(Math.round)} vs ${want.map(Math.round)}`)
})

test('rose: with the pan margin, a margin-sized pan cannot carry it off screen', () => {
  for (const [w, h] of SCREENS) {
    for (const d of [0, 30, 90, 160]) {
      const v = hostRequest(w, h, deg(d))
      const screen = screenSize(v, w / h)
      const m = panMargin(screen, v.rotation)
      const at = rosePosition(v, screen, COMPASS.radius, { panMargin: true })
      // The host moves the image with the chart: the rose moves on screen by
      // the pan, up to the margin in each screen direction.
      const css = v.resolution * v.pixelRatio
      const cx = (v.extent[2] - v.extent[0]) / css / 2, cy = (v.extent[3] - v.extent[1]) / css / 2
      // The rose's screen position, from its image position (inverse of screenToImage).
      const ix = at[0] - cx, iy = -(at[1] - cy)
      const cos = Math.cos(v.rotation), sin = Math.sin(v.rotation)
      const sx = w / 2 + ix * cos + iy * sin, sy = h / 2 + (ix * sin - iy * cos)
      assert.ok(Math.abs(sx - (COMPASS.insetX + m.w)) < 2 && Math.abs(sy - (h - COMPASS.insetY - m.h)) < 2, `${w}×${h} at ${d}°: rose in by the margin`)
      for (const [px, py] of [[-m.w, 0], [0, m.h], [-m.w, m.h]]) {
        assert.ok(sx + px >= 0 && sy + py <= h, `${w}×${h} at ${d}°: on screen after a pan of ${px}, ${py}`)
      }
    }
  }
})

test('rose: on a rotated map, still whole on screen after a turn under the host threshold', () => {
  const r = COMPASS.radius
  for (const [w, h] of [...SCREENS, [2560, 1440], [3840, 2160]] as [number, number][]) {
    for (const d of [3, 30, 90, 160, 250, 357]) {
      const v = hostRequest(w, h, deg(d))
      const [sx, sy] = imageToScreen(v, w, h, rosePosition(v, screenSize(v, w / h)))
      // The image turns with the map about the screen's centre, up to just under 5° either way.
      for (const turn of [-1, 1].map((k) => k * (FSK_ROTATION_THRESHOLD - 1e-6))) {
        const ox = sx - w / 2, oy = sy - h / 2
        const tx = w / 2 + ox * Math.cos(turn) - oy * Math.sin(turn)
        const ty = h / 2 + ox * Math.sin(turn) + oy * Math.cos(turn)
        assert.ok(tx >= r - 0.5 && ty <= h - r + 0.5, `${w}×${h} at ${d}°, turned ${turn > 0 ? '+' : '-'}5°: rose at ${Math.round(tx)}, ${Math.round(ty)}`)
      }
    }
  }
})

test('rose: north up, no turn inset (it sits exactly on its corner)', () => {
  for (const [w, h] of SCREENS) {
    const v = hostRequest(w, h, 0)
    const [sx, sy] = imageToScreen(v, w, h, rosePosition(v, screenSize(v)))
    assert.ok(Math.abs(sx - COMPASS.insetX) < 1 && Math.abs(sy - (h - COMPASS.insetY)) < 1, `${w}×${h}`)
  }
})

test('mercator: EPSG:3857 metres for known points', () => {
  const half = Math.PI * 6378137
  for (const x of mercator([0, 0])) assert.ok(Math.abs(x) < 1e-6)
  assert.ok(Math.abs(mercator([180, 0])[0] - half) < 1e-6)
  assert.ok(Math.abs(mercator([0, 85.0511287798])[1] - half) < 1)
  assert.ok(Math.abs(mercator([-90, -45])[1] + mercator([90, 45])[1]) < 1e-6)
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
    const corner = roseOnScreen(w, h, v.rotation)
    const base: [number, number] = [corner[0], corner[1] - up]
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

test('rose: when the host reports the turn, it sits exactly on its corner at the rotation now, with no turn inset', () => {
  for (const [w, h] of SCREENS) {
    for (const d of [0, 3, 30, 90, 160, 250, 357]) {
      const v = hostRequest(w, h, deg(d))
      const screen = screenSize(v, w / h)
      // The map turned under the host's threshold: no new request, only map.view.
      for (const turn of [-4.9, -1, 0, 1, 4.9]) {
        const now = { ...v, rotation: v.rotation + deg(turn) }
        const want = screenToImage(now, w, h, [COMPASS.insetX, h - COMPASS.insetY])
        const got = rosePosition(now, screen, COMPASS.radius, { followsTurn: true })
        assert.ok(Math.hypot(got[0] - want[0], got[1] - want[1]) < 2, `${w}×${h} at ${d}° turned ${turn}°: ${got.map(Math.round)} vs ${want.map(Math.round)}`)
        // Whole on screen, as drawn for this rotation.
        const [sx, sy] = imageToScreen(now, w, h, got)
        assert.ok(sx >= COMPASS.radius - 0.5 && sy <= h - COMPASS.radius + 0.5, `${w}×${h} at ${d}° turned ${turn}°`)
      }
    }
  }
})

test('pirate: upright on screen at the rotation now', () => {
  const v = hostRequest(1280, 800, deg(30))
  const now = { ...v, rotation: deg(34) }
  const at = rosePosition(now, screenSize(v), COMPASS.radius, { followsTurn: true })
  const p = piratePosition(now, at)
  assert.equal(p.angle, -deg(34))
  // Straight above the rose on screen.
  const [rx, ry] = imageToScreen(now, 1280, 800, at)
  const [px, py] = imageToScreen(now, 1280, 800, [p.x, p.y])
  assert.ok(Math.abs(px - rx) < 1e-6 && py < ry)
})
