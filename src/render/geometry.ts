// Ocean polygons from one source vector tile, turned into hand-drawn rings in
// world pixels at that zoom. Each ring is clipped to the source tile's exact
// square, so neighbouring source tiles never overlap; edges that lie on the
// square are "artificial" (filled, never inked). All randomness is a function
// of world position, so a coastline crossing a tile edge matches on both sides.
import type { MvtLayer } from '../mvt'
import { TILE_PX } from './constants'
import { vnoise } from './noise'

const SIMPLIFY_PX = 0.35
const DENSIFY_PX = 5
const WOBBLE_PX = 1.7
const WOBBLE_WAVE_PX = 17
const MIN_RING_PX = 1.2
/** Ripple tiers: 2 = large coastline, 1 = medium island, 0 = small island. */
const TIER_LARGE_PX = 60
const TIER_MEDIUM_PX = 14
const ON_EDGE_EPS = 1e-7

export interface Ring {
  x: Float64Array
  y: Float64Array
  /** coast[i] = 1 when edge i → i+1 (wrapping) is real coastline. */
  coast: Uint8Array
  tier: 0 | 1 | 2
  minX: number
  minY: number
  maxX: number
  maxY: number
}

interface Square {
  x0: number
  y0: number
  x1: number
  y1: number
}

/** A whole-tile ocean ring, used when a source tile is missing. */
export function fullOceanRing(tx: number, ty: number): Ring {
  const sq = squareOf(tx, ty)
  return finishRing([sq.x0, sq.x1, sq.x1, sq.x0], [sq.y0, sq.y0, sq.y1, sq.y1], new Uint8Array(4), 2)
}

const squareOf = (tx: number, ty: number): Square => ({ x0: tx * TILE_PX, y0: ty * TILE_PX, x1: (tx + 1) * TILE_PX, y1: (ty + 1) * TILE_PX })

export function oceanRings(water: MvtLayer | undefined, tx: number, ty: number): Ring[] {
  if (!water) return []
  const sq = squareOf(tx, ty)
  const scale = TILE_PX / water.extent
  const out: Ring[] = []
  for (const f of water.features) {
    if (f.type !== 3 || f.properties.class !== 'ocean') continue
    for (const flat of f.geometry) {
      let n = flat.length / 2
      // Drop the closing duplicate; rings are implicitly closed from here on.
      if (n > 1 && flat[0] === flat[flat.length - 2] && flat[1] === flat[flat.length - 1]) n--
      if (n < 3) continue
      const px: number[] = []
      const py: number[] = []
      let crosses = false
      for (let i = 0; i < n; i++) {
        const gx = flat[i * 2]
        const gy = flat[i * 2 + 1]
        if (gx <= 0 || gx >= water.extent || gy <= 0 || gy >= water.extent) crosses = true
        px.push(sq.x0 + gx * scale)
        py.push(sq.y0 + gy * scale)
      }
      const [cx, cy] = clip(px, py, sq)
      if (cx.length < 3) continue
      const ring = processRing(cx, cy, sq, crosses)
      if (ring) out.push(ring)
    }
  }
  return out
}

/** Sutherland–Hodgman against the four sides of the square. */
function clip(px: number[], py: number[], sq: Square): [number[], number[]] {
  let xs = px
  let ys = py
  const sides: Array<[(x: number, y: number) => boolean, (ax: number, ay: number, bx: number, by: number) => [number, number]]> = [
    [(x) => x >= sq.x0, (ax, ay, bx, by) => [sq.x0, ay + ((by - ay) * (sq.x0 - ax)) / (bx - ax)]],
    [(x) => x <= sq.x1, (ax, ay, bx, by) => [sq.x1, ay + ((by - ay) * (sq.x1 - ax)) / (bx - ax)]],
    [(_x, y) => y >= sq.y0, (ax, ay, bx, by) => [ax + ((bx - ax) * (sq.y0 - ay)) / (by - ay), sq.y0]],
    [(_x, y) => y <= sq.y1, (ax, ay, bx, by) => [ax + ((bx - ax) * (sq.y1 - ay)) / (by - ay), sq.y1]]
  ]
  for (const [inside, cut] of sides) {
    const ox: number[] = []
    const oy: number[] = []
    const n = xs.length
    for (let i = 0; i < n; i++) {
      const ax = xs[(i + n - 1) % n]
      const ay = ys[(i + n - 1) % n]
      const bx = xs[i]
      const by = ys[i]
      const aIn = inside(ax, ay)
      const bIn = inside(bx, by)
      if (bIn) {
        if (!aIn) {
          const [ix, iy] = cut(ax, ay, bx, by)
          ox.push(ix)
          oy.push(iy)
        }
        ox.push(bx)
        oy.push(by)
      } else if (aIn) {
        const [ix, iy] = cut(ax, ay, bx, by)
        ox.push(ix)
        oy.push(iy)
      }
    }
    xs = ox
    ys = oy
    if (xs.length === 0) break
  }
  return [xs, ys]
}

function onSquare(x: number, y: number, sq: Square): boolean {
  return Math.abs(x - sq.x0) < ON_EDGE_EPS || Math.abs(x - sq.x1) < ON_EDGE_EPS || Math.abs(y - sq.y0) < ON_EDGE_EPS || Math.abs(y - sq.y1) < ON_EDGE_EPS
}

function sameSide(ax: number, ay: number, bx: number, by: number, sq: Square): boolean {
  const e = ON_EDGE_EPS
  return (
    (Math.abs(ax - sq.x0) < e && Math.abs(bx - sq.x0) < e) ||
    (Math.abs(ax - sq.x1) < e && Math.abs(bx - sq.x1) < e) ||
    (Math.abs(ay - sq.y0) < e && Math.abs(by - sq.y0) < e) ||
    (Math.abs(ay - sq.y1) < e && Math.abs(by - sq.y1) < e)
  )
}

function processRing(px: number[], py: number[], sq: Square, crosses: boolean): Ring | null {
  const n = px.length
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, px[i]); maxX = Math.max(maxX, px[i])
    minY = Math.min(minY, py[i]); maxY = Math.max(maxY, py[i])
  }
  const size = Math.max(maxX - minX, maxY - minY)
  if (!crosses && size < MIN_RING_PX) return null
  const tier: 0 | 1 | 2 = crosses || size >= TIER_LARGE_PX ? 2 : size >= TIER_MEDIUM_PX ? 1 : 0

  // Close the ring explicitly for simplification: index n repeats index 0.
  const cx = [...px, px[0]]
  const cy = [...py, py[0]]
  const artificial = new Uint8Array(n)
  const locked = new Uint8Array(n + 1)
  locked[0] = locked[n] = 1
  for (let i = 0; i < n; i++) {
    if (sameSide(cx[i], cy[i], cx[i + 1], cy[i + 1], sq)) {
      artificial[i] = 1
      locked[i] = locked[i + 1] = 1
    }
  }
  let far = 0
  let farD = -1
  for (let i = 1; i < n; i++) {
    const d = (cx[i] - cx[0]) ** 2 + (cy[i] - cy[0]) ** 2
    if (d > farD) { farD = d; far = i }
  }
  locked[far] = 1
  const keep = new Uint8Array(n + 1)
  let prev = 0
  for (let i = 1; i <= n; i++) {
    if (!locked[i]) continue
    keep[prev] = keep[i] = 1
    simplify(cx, cy, prev, i, SIMPLIFY_PX * SIMPLIFY_PX, keep)
    prev = i
  }

  const ox: number[] = []
  const oy: number[] = []
  const coast: number[] = []
  let a = 0
  for (let b = 1; b <= n; b++) {
    if (!keep[b]) continue
    const isArtificial = b === a + 1 && artificial[a] === 1
    const steps = isArtificial ? 1 : Math.max(1, Math.ceil(Math.hypot(cx[b] - cx[a], cy[b] - cy[a]) / DENSIFY_PX))
    for (let s = 0; s < steps; s++) {
      const t = s / steps
      const [wx, wy] = wobble(cx[a] + (cx[b] - cx[a]) * t, cy[a] + (cy[b] - cy[a]) * t, sq)
      ox.push(wx)
      oy.push(wy)
      coast.push(isArtificial ? 0 : 1)
    }
    a = b
  }
  if (ox.length < 3) return null
  return finishRing(ox, oy, Uint8Array.from(coast), tier)
}

function finishRing(x: number[], y: number[], coast: Uint8Array, tier: 0 | 1 | 2): Ring {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (let i = 0; i < x.length; i++) {
    minX = Math.min(minX, x[i]); maxX = Math.max(maxX, x[i])
    minY = Math.min(minY, y[i]); maxY = Math.max(maxY, y[i])
  }
  return { x: Float64Array.from(x), y: Float64Array.from(y), coast, tier, minX, minY, maxX, maxY }
}

/** Points on the source tile's square stay put, so both neighbours share them exactly. */
function wobble(x: number, y: number, sq: Square): [number, number] {
  if (onSquare(x, y, sq)) return [x, y]
  const u = x / WOBBLE_WAVE_PX
  const v = y / WOBBLE_WAVE_PX
  return [x + vnoise(u, v, 101) * WOBBLE_PX, y + vnoise(u, v, 202) * WOBBLE_PX]
}

function simplify(px: number[], py: number[], first: number, last: number, tol2: number, keep: Uint8Array): void {
  const stack: Array<[number, number]> = [[first, last]]
  while (stack.length) {
    const [i0, i1] = stack.pop()!
    let maxD = -1
    let idx = -1
    const x0 = px[i0], y0 = py[i0], dx = px[i1] - x0, dy = py[i1] - y0
    const len2 = dx * dx + dy * dy
    for (let i = i0 + 1; i < i1; i++) {
      const cross = (px[i] - x0) * dy - (py[i] - y0) * dx
      const d = len2 === 0 ? (px[i] - x0) ** 2 + (py[i] - y0) ** 2 : (cross * cross) / len2
      if (d > maxD) { maxD = d; idx = i }
    }
    if (maxD > tol2) {
      keep[idx] = 1
      stack.push([i0, idx], [idx, i1])
    }
  }
}

/** Even-odd point-in-ocean test over one source tile's rings. */
export function inOcean(rings: Ring[], x: number, y: number): boolean {
  let inside = false
  for (const r of rings) {
    if (x < r.minX || x > r.maxX || y < r.minY || y > r.maxY) continue
    const n = r.x.length
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const xi = r.x[i], yi = r.y[i], xj = r.x[j], yj = r.y[j]
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
    }
  }
  return inside
}

/**
 * True when any real coastline edge touches the box, between its vertices
 * too: for a box smaller than the 5 px between vertices (the water check
 * at a view zoomed in past the chart). Not used by the renderer, whose
 * placements `coastInBox` fixes.
 */
export function coastCrossesBox(rings: Ring[], x0: number, y0: number, x1: number, y1: number): boolean {
  for (const r of rings) {
    if (r.maxX < x0 || r.minX > x1 || r.maxY < y0 || r.minY > y1) continue
    const n = r.x.length
    for (let i = 0; i < n; i++) {
      if (!r.coast[i]) continue
      const j = (i + 1) % n
      if (segmentInBox(r.x[i], r.y[i], r.x[j], r.y[j], x0, y0, x1, y1)) return true
    }
  }
  return false
}

/** Whether the segment (ax, ay)–(bx, by) touches the box (Liang–Barsky clipping). */
function segmentInBox(ax: number, ay: number, bx: number, by: number, x0: number, y0: number, x1: number, y1: number): boolean {
  const dx = bx - ax, dy = by - ay
  let t0 = 0, t1 = 1
  for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dy, ay - y0], [dy, y1 - ay]]) {
    if (p === 0) {
      if (q < 0) return false
    } else {
      const t = q / p
      if (p < 0) t0 = Math.max(t0, t)
      else t1 = Math.min(t1, t)
      if (t0 > t1) return false
    }
  }
  return true
}

/** True when any real coastline vertex lies inside the box. Edges are ≤ 5 px after densifying. */
export function coastInBox(rings: Ring[], x0: number, y0: number, x1: number, y1: number): boolean {
  for (const r of rings) {
    if (r.maxX < x0 || r.minX > x1 || r.maxY < y0 || r.minY > y1) continue
    const n = r.x.length
    for (let i = 0; i < n; i++) {
      if (!r.coast[i] && !r.coast[(i + n - 1) % n]) continue
      if (r.x[i] >= x0 && r.x[i] <= x1 && r.y[i] >= y0 && r.y[i] <= y1) return true
    }
  }
  return false
}
