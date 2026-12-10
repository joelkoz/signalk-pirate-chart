// The sea monster: the rules behind the overlay that now and then shows a
// sea serpent, a kraken, a whale or a shark surfacing in the open water of a
// pirate chart.
// Pure, so the background runtime (web/src/sea-monster.ts), the server's
// water check and the tests share them.
import { TILE_PX } from '../render/constants'
import { latToTileY, lonToTileX } from './grid'

/** A random number in [0, 1), e.g. Math.random. */
export type Rand = () => number

export const MONSTER = {
  /** Wait between surfacings, ms. */
  minDelayMs: 30_000,
  maxDelayMs: 90_000,
  /** How long one surfacing lasts, ms. */
  durationMs: 9_000,
  /** Length of the curved path it swims, CSS px. */
  minPathPx: 160,
  maxPathPx: 260,
  /** Keep the whole path this far inside the view, CSS px. */
  marginPx: 70,
  /** A view that shifts the screen less than this while a surfacing is planned keeps the plan, CSS px: half the margin. */
  planShiftPx: 35,
  /** Open water needed around each point of the path, CSS px: about half a monster. */
  clearancePx: 50,
  /** Points of the path checked for open water. */
  samples: 7,
  /** Paths tried per surfacing (one water check for all of them). */
  candidates: 6,
  /** The least time between animation frames it asks the host for, ms (15 fps). */
  liveIntervalMs: 66,
  /** How soon to try once more after the host refused a frame as too early, ms. */
  retryMs: 8,
  /**
   * Refusals in a row after which it waits for the view to settle: the host
   * refuses every live frame while the view moves, and following the vessel
   * it glides for most of each position update.
   */
  settleAfter: 3,
  /** The longest it waits for the view to settle, ms (no `map.view`, or none comes). */
  settleMaxMs: 1_000,
  /** Tries at the empty frame that ends a surfacing. */
  clearTries: 10
} as const

export const MONSTER_KINDS = ['serpent', 'kraken', 'whale', 'shark'] as const
export type MonsterKind = (typeof MONSTER_KINDS)[number]

/**
 * One painted picture of a monster, in `assets/monsters/<file>.webp`, facing
 * right. `waterline` is the row (image px from the top) where the body meets
 * the water: above it the monster rises out of the sea, below it is the
 * painted water it rises from. `bodyX` is the column the visible body is
 * centred on (a diving tail sits well left of the middle): the ripple rings
 * spread from there.
 */
export interface MonsterPose {
  file: string
  width: number
  height: number
  waterline: number
  bodyX: number
}

/**
 * How one monster can look: optionally a pose it surfaces in (fins first,
 * arms first, a back like an island), optionally one it shows next, once
 * up (the shark low in the water, before it lunges), the pose it swims in, optionally one it takes
 * just before it dives (the shark banking, the whale rolling head-down), and
 * optionally one it dives in (a tail or a fluke going under).
 */
export interface MonsterLook {
  appear?: MonsterPose
  burst?: MonsterPose
  rest: MonsterPose
  predive?: MonsterPose
  sink?: MonsterPose
}

/** The kraken's arms in a whirlpool, whatever it holds: they come up first and go down last. */
const KRAKEN_DIVE: MonsterPose = { file: 'kraken-dive', width: 400, height: 247, waterline: 172, bodyX: 170 }

/** The art, by kind: its width on screen (CSS px) and the looks to pick from. */
export const MONSTER_ART: Record<MonsterKind, { widthPx: number; looks: MonsterLook[] }> = {
  serpent: {
    widthPx: 150,
    looks: [
      {
        appear: { file: 'serpent-roar', width: 400, height: 263, waterline: 208, bodyX: 251 },
        rest: { file: 'serpent-calm', width: 400, height: 263, waterline: 208, bodyX: 246 },
        sink: { file: 'serpent-dive', width: 400, height: 198, waterline: 143, bodyX: 73 }
      }
    ]
  },
  kraken: {
    widthPx: 130,
    looks: [
      { appear: KRAKEN_DIVE, rest: { file: 'kraken-bottle', width: 400, height: 340, waterline: 265, bodyX: 196 }, sink: KRAKEN_DIVE },
      { appear: KRAKEN_DIVE, rest: { file: 'kraken-hat', width: 400, height: 356, waterline: 281, bodyX: 179 }, sink: KRAKEN_DIVE }
    ]
  },
  whale: {
    widthPx: 150,
    looks: [
      {
        appear: { file: 'whale-appear', width: 400, height: 169, waterline: 112, bodyX: 209 },
        rest: { file: 'whale', width: 400, height: 331, waterline: 265, bodyX: 247 },
        predive: { file: 'whale-turn', width: 400, height: 274, waterline: 214, bodyX: 193 },
        sink: { file: 'whale-dive', width: 400, height: 285, waterline: 219, bodyX: 104 }
      }
    ]
  },
  shark: {
    widthPx: 150,
    looks: [
      {
        appear: { file: 'shark-appear', width: 400, height: 108, waterline: 67, bodyX: 228 },
        burst: { file: 'shark-low', width: 400, height: 167, waterline: 127, bodyX: 236 },
        rest: { file: 'shark-lunge', width: 400, height: 233, waterline: 177, bodyX: 231 },
        predive: { file: 'shark-turn', width: 400, height: 242, waterline: 184, bodyX: 201 },
        sink: { file: 'shark-dive', width: 400, height: 217, waterline: 163, bodyX: 77 }
      }
    ]
  }
}

/** Every picture file of the art, once. */
export const monsterFiles = (): string[] =>
  [...new Set(Object.values(MONSTER_ART).flatMap((a) => a.looks.flatMap((l) => lookPoses(l).map((p) => p.file))))]

/** A look's poses in the order it shows them: appear, burst, rest, predive, sink, where it has them. */
export const lookPoses = (l: MonsterLook): MonsterPose[] =>
  [l.appear, l.burst, l.rest, l.predive, l.sink].filter((p): p is MonsterPose => p !== undefined)

/** A point in CSS px of the overlay image, or lon/lat. */
export type Pt = [number, number]

/** A quadratic Bézier curve: start, control, end. */
export type Path = [Pt, Pt, Pt]

export const nextDelayMs = (rand: Rand): number => MONSTER.minDelayMs + rand() * (MONSTER.maxDelayMs - MONSTER.minDelayMs)

const pickOf = <T>(rand: Rand, list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(rand() * list.length))]

export const pickKind = (rand: Rand): MonsterKind => pickOf(rand, MONSTER_KINDS)

/** One of the kind's looks, e.g. the kraken with its bottle or its hat. */
export const pickLook = (rand: Rand, kind: MonsterKind): MonsterLook => pickOf(rand, MONSTER_ART[kind].looks)

export function pointAt([a, c, b]: Path, s: number): Pt {
  const u = 1 - s
  return [u * u * a[0] + 2 * u * s * c[0] + s * s * b[0], u * u * a[1] + 2 * u * s * c[1] + s * s * b[1]]
}

/** The direction of travel at s, radians (0 = east, clockwise on screen). */
export function headingAt([a, c, b]: Path, s: number): number {
  const dx = 2 * (1 - s) * (c[0] - a[0]) + 2 * s * (b[0] - c[0])
  const dy = 2 * (1 - s) * (c[1] - a[1]) + 2 * s * (b[1] - c[1])
  return Math.atan2(dy, dx)
}

/**
 * Which way the pictures face for a whole surfacing: 1 (as drawn, right) or
 * -1 (mirrored, left), from where it starts to where it ends. Give it the
 * path as it lies on screen (`randomPath`'s, before `screenToImage`): on a
 * rotated map, left and right on screen are not west and east. Never per
 * frame: a curve that swings past the vertical would flip it mid-swim.
 */
export const facingOf = ([a, , b]: Path): 1 | -1 => (b[0] >= a[0] ? 1 : -1)

/**
 * The facing to draw with now, for a path in the north-up image (CSS px) on
 * a map turned by `rotation` (radians clockwise): `facing` kept until the
 * path runs the other way on screen by more than 30° past the vertical, so a
 * head-up turn mid-surfacing never leaves it swimming backwards, and a path
 * near the vertical does not flip on a small turn.
 */
export function facingNow(facing: 1 | -1, [a, , b]: Path, rotation: number): 1 | -1 {
  const ix = b[0] - a[0]
  const iy = b[1] - a[1]
  // Screen x of the path's direction: the image turned clockwise by the rotation.
  const sx = Math.cos(rotation) * ix - Math.sin(rotation) * iy
  return sx * facing < -0.5 * Math.hypot(ix, iy) ? (-facing as 1 | -1) : facing
}

/**
 * How much later than the granted interval to send the next live frame, ms:
 * enough to absorb message-passing jitter, so the host never sees a frame
 * as early and drops it.
 */
export const paceMarginMs = (liveMs: number): number => Math.max(3, Math.round(liveMs * 0.08))

/** What became of a live frame. */
export type Sent = 'accepted' | 'throttled' | 'refused' | 'skipped'

/** How long to wait before the next live frame, ms, or until the view settles. */
export type Wait = number | 'settle'

/**
 * Paces live frames. After one the host took: its granted interval plus a
 * small margin. After a throttle: one quick retry, then the interval, and
 * after `MONSTER.settleAfter` in a row, wait for the view to settle (the
 * host refuses every live frame while it moves, so retrying then only
 * redraws and throws away full frames).
 */
export class LivePacer {
  private last = -Infinity
  private throttled = 0

  constructor(private readonly liveMs: () => number) {}

  /** The wait before the next frame, given what became of the last one at `now`. */
  next(sent: Sent, now: number): Wait {
    const live = this.liveMs()
    if (sent === 'accepted') {
      this.last = now
      this.throttled = 0
      return live + paceMarginMs(live)
    }
    if (sent !== 'throttled') return live
    this.throttled++
    if (this.throttled >= MONSTER.settleAfter) {
      this.throttled = 0
      return 'settle'
    }
    if (this.throttled === 1) return MONSTER.retryMs
    return Math.max(live, this.last + live + paceMarginMs(live) - now)
  }
}

/** `n` evenly spaced points from start to end. */
export const samplePath = (path: Path, n: number = MONSTER.samples): Pt[] =>
  Array.from({ length: n }, (_, i) => pointAt(path, n === 1 ? 0 : i / (n - 1)))

/**
 * A random curved path inside a view of `width` × `height` CSS px: a start, an
 * end at a random heading and length, and a control point pushed sideways so
 * the path bends. Null when the view is too small to hold one.
 */
export function randomPath(rand: Rand, width: number, height: number): Path | null {
  const m = MONSTER.marginPx
  // Too small only when no heading fits: a narrow portrait screen still takes an upright path.
  if (Math.min(width, height) < 2 * m + 1 || Math.max(width, height) < 2 * m + MONSTER.minPathPx) return null
  for (let tries = 0; tries < 20; tries++) {
    const a: Pt = [m + rand() * (width - 2 * m), m + rand() * (height - 2 * m)]
    const len = MONSTER.minPathPx + rand() * (MONSTER.maxPathPx - MONSTER.minPathPx)
    const h = rand() * 2 * Math.PI
    const b: Pt = [a[0] + Math.cos(h) * len, a[1] + Math.sin(h) * len]
    if (b[0] < m || b[0] > width - m || b[1] < m || b[1] > height - m) continue
    const bend = (rand() < 0.5 ? -1 : 1) * (0.2 + 0.25 * rand()) * len
    // Bend to the side drawn, or else the other: the whole curve, not only its ends, keeps the margin.
    for (const side of [1, -1]) {
      const c: Pt = [(a[0] + b[0]) / 2 - Math.sin(h) * bend * side, (a[1] + b[1]) / 2 + Math.cos(h) * bend * side]
      const [x0, y0, x1, y1] = curveBox([a, c, b])
      if (x0 >= m && x1 <= width - m && y0 >= m && y1 <= height - m) return [a, c, b]
    }
  }
  return null
}

/** The box [x0, y0, x1, y1] around a quadratic curve: its ends and, per axis, its turning point. */
export function curveBox([a, c, b]: Path): [number, number, number, number] {
  const range = (i: 0 | 1): [number, number] => {
    const vs = [a[i], b[i]]
    const d = a[i] - 2 * c[i] + b[i]
    const t = d === 0 ? -1 : (a[i] - c[i]) / d
    if (t > 0 && t < 1) vs.push((1 - t) ** 2 * a[i] + 2 * (1 - t) * t * c[i] + t * t * b[i])
    return [Math.min(...vs), Math.max(...vs)]
  }
  const [x0, x1] = range(0)
  const [y0, y1] = range(1)
  return [x0, y0, x1, y1]
}

const ease = (x: number): number => x * x * (3 - 2 * x)
const clamp01 = (x: number): number => Math.max(0, Math.min(1, x))

/** How long a change of pose takes, as a share of the surfacing (about 0.1 s). */
export const POSE_CUT = 0.012

/** 0 before `at`, 1 after it, changing over POSE_CUT centred on it. */
const cut = (t: number, at: number, width = POSE_CUT): number => ease(clamp01((t - at) / width + 0.5))

/** When the poses change, as a share of the surfacing. */
export const POSE_AT = { swim: 0.27, swimOn: 0.38, predive: 0.66, dive: 0.76 }

/**
 * How long the painted water under the poses takes to blend from one pose's
 * to the next, as a share of the surfacing (about 0.8 s). The monster itself
 * changes in a cut; only the water blends.
 */
export const WATER_BLEND = 0.09

/** Which pose weights are showing: `appear`, `burst`, `predive` and `sink`; the swimming pose takes the rest. */
export interface PoseWeights {
  appear: number
  burst: number
  predive: number
  sink: number
}

function poseWeights(t: number, width: number): PoseWeights {
  return {
    appear: 1 - cut(t, POSE_AT.swim, width),
    burst: cut(t, POSE_AT.swim, width) - cut(t, POSE_AT.swimOn, width),
    predive: cut(t, POSE_AT.predive, width) - cut(t, POSE_AT.dive, width),
    sink: cut(t, POSE_AT.dive, width)
  }
}

export interface Ripple {
  /** Where on the path the ring spreads: where it surfaced (0) or sank (1). */
  at: 0 | 1
  /** How far the ring has spread, 0..1. */
  p: number
}

export interface Phase extends PoseWeights {
  /** Time, 0..1 of the surfacing. */
  t: number
  /** Position along the path, 0..1. */
  s: number
  /** The pose weights blended over WATER_BLEND, for the painted water under the poses. */
  water: PoseWeights
  /** How far out of the water, 0..1; also its opacity. */
  rise: number
  ripples: Ripple[]
}

/** The look of a surfacing at `t`, 0..1 of its duration: rise (in its surfacing pose), burst, swim, pre-dive, dive and sink. */
export function phaseAt(t: number): Phase {
  t = clamp01(t)
  const rise = ease(clamp01(Math.min(t / 0.15, (1 - t) / 0.2)))
  const ripples: Ripple[] = []
  if (t < 0.35) ripples.push({ at: 0, p: t / 0.35 })
  if (t > 0.75) ripples.push({ at: 1, p: (t - 0.75) / 0.25 })
  // It rises in its surfacing pose (fins, a roar, arms first), changes to
  // swim (after a burst pose, for one that has it), and to its pre-dive and
  // diving poses before it goes under. Each change is a cut (POSE_CUT, under
  // two frames), never a slow blend, as two half-clear monsters read as a
  // ghosted double. Only the painted water under the poses blends.
  return { t, s: 0.05 + 0.9 * ease(t), ...poseWeights(t, POSE_CUT), water: poseWeights(t, WATER_BLEND), rise, ripples }
}

// --- Web Mercator, as the overlay image is laid out (EPSG:3857 metres) ---

const R = 6378137

export const lonLatToMerc = ([lon, lat]: Pt): Pt => [
  (lon * Math.PI * R) / 180,
  R * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
]

export const mercToLonLat = ([x, y]: Pt): Pt => [(x / R) * (180 / Math.PI), (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * (180 / Math.PI)]

/** The part of an overlay request that places the image on the map. */
export interface ImageBox {
  extent: [number, number, number, number]
  /** Metres per image pixel. */
  resolution: number
  pixelRatio: number
}

/** Earth's circumference in EPSG:3857 metres: one copy of the world. */
const WORLD_M = 2 * Math.PI * R

/** A longitude in -180..180. The host's padded image can run past ±180. */
export const wrapLon = (lon: number): number => ((((lon + 180) % 360) + 360) % 360) - 180

/**
 * CSS px of the overlay image → lon/lat. Near the antimeridian the longitude
 * can pass ±180, which keeps a path continuous (sampled the short way);
 * `formatPoints` wraps it for the server.
 */
export const cssToLonLat = (box: ImageBox, [x, y]: Pt): Pt =>
  mercToLonLat([box.extent[0] + x * box.pixelRatio * box.resolution, box.extent[3] - y * box.pixelRatio * box.resolution])

/**
 * Whether two `[west, south, east, north]` boxes overlap. Either may cross
 * the antimeridian, as `west > east` (how the host reports such a view).
 */
export function boundsOverlap(a: [number, number, number, number], b: [number, number, number, number]): boolean {
  if (a[1] >= b[3] || b[1] >= a[3]) return false
  const spans = ([w, , e]: [number, number, number, number]): Pt[] => (w <= e ? [[w, e]] : [[w, 180], [-180, e]])
  return spans(a).some(([w1, e1]) => spans(b).some(([w2, e2]) => w1 < e2 && w2 < e1))
}

/**
 * A point on screen (CSS px from the top-left of a screen `w` × `h`) → CSS px
 * of the north-up overlay image. The host turns the image clockwise by the
 * map's `rotation` around the view's centre: the image's centre, or `center`
 * (EPSG:3857 metres, from `map.view`) once the view has moved inside the
 * host's margin without a new request.
 */
export function screenToImage(v: ImageBox & { rotation: number }, screen: { w: number; h: number }, [x, y]: Pt, center?: Pt): Pt {
  const css = v.resolution * v.pixelRatio
  const dx = x - screen.w / 2
  const dy = y - screen.h / 2
  const c = Math.cos(v.rotation)
  const s = Math.sin(v.rotation)
  // The view's centre from the image's centre, in image px (y down); x taken the short way round the world.
  let ox = 0
  let oy = 0
  if (center) {
    const mx = center[0] - (v.extent[0] + v.extent[2]) / 2
    ox = (mx - WORLD_M * Math.round(mx / WORLD_M)) / css
    oy = -(center[1] - (v.extent[1] + v.extent[3]) / 2) / css
  }
  return [(v.extent[2] - v.extent[0]) / css / 2 + ox + c * dx + s * dy, (v.extent[3] - v.extent[1]) / css / 2 + oy - s * dx + c * dy]
}

/** Where the view is: its centre (EPSG:3857 metres) and the map's rotation. */
export interface ViewAt {
  center: Pt
  rotation: number
}

/**
 * The furthest (CSS px) any point of the screen can have shifted between two
 * views at the same zoom, `css` metres per CSS px: how far the centre moved,
 * plus how far a turn swings the screen's corner.
 */
export function viewShiftPx(a: ViewAt, b: ViewAt, screen: { w: number; h: number }, css: number): number {
  let mx = b.center[0] - a.center[0]
  mx -= WORLD_M * Math.round(mx / WORLD_M)
  const turn = b.rotation - a.rotation
  const half = Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) / 2
  return Math.hypot(mx, b.center[1] - a.center[1]) / css + Math.hypot(screen.w, screen.h) * Math.sin(half)
}

/**
 * Lon/lat → CSS px of the overlay image, in the copy of the world the image
 * shows: across the antimeridian a point at -179° lies just east of an
 * image centred at 179°.
 */
export function lonLatToCss(box: ImageBox, p: Pt): Pt {
  let [mx, my] = lonLatToMerc(p)
  mx += WORLD_M * Math.round(((box.extent[0] + box.extent[2]) / 2 - mx) / WORLD_M)
  return [(mx - box.extent[0]) / box.resolution / box.pixelRatio, (box.extent[3] - my) / box.resolution / box.pixelRatio]
}

// --- The water check (GET /api/chartsets/:id/water) ---

/** Points in one water check: what the runtime sends, its candidate paths' samples. */
export const WATER_MAX_POINTS = MONSTER.candidates * MONSTER.samples
/**
 * The largest clearance checked, world px at the chart zoom: a view up to
 * about 1.4 zooms below the chart's least zoom (inside the chart's zooms it
 * is at most about 71).
 */
export const WATER_MAX_RADIUS = 128
/**
 * Distinct source tiles one water check may read. Each is decoded on the
 * server's event loop (about 1 ms a tile on a fast machine, several times
 * that on a Pi), so a check is capped well under the ring cache: a normal
 * one over a screen of open water needs a dozen or two.
 */
export const WATER_MAX_TILES = 48

/**
 * The source tiles (`z/x/y`) a water check of `pts` with clearance `r` world
 * px at zoom `z` reads: the tiles under each point's box. The server refuses
 * a check that needs more than `WATER_MAX_TILES`; the runtime drops
 * candidate paths until it fits.
 */
export function waterTiles(z: number, pts: Pt[], r: number): Set<string> {
  const tiles = new Set<string>()
  for (const [lon, lat] of pts) {
    const wx = lonToTileX(lon, z) * TILE_PX
    const wy = latToTileY(lat, z) * TILE_PX
    for (let ty = Math.floor((wy - r) / TILE_PX); ty <= Math.floor((wy + r) / TILE_PX); ty++)
      for (let tx = Math.floor((wx - r) / TILE_PX); tx <= Math.floor((wx + r) / TILE_PX); tx++) tiles.add(`${z}/${tx}/${ty}`)
  }
  return tiles
}

/**
 * The chart zoom to check water at for a view at `viewZoom`, and the clearance
 * there in world px. Null when the chart's zooms are too far from the view
 * for the clearance to mean anything.
 */
export function waterQuery(viewZoom: number, minzoom: number, maxzoom: number): { z: number; r: number } | null {
  const z = Math.max(minzoom, Math.min(maxzoom, Math.round(viewZoom)))
  const r = Math.max(1, Math.round(MONSTER.clearancePx * 2 ** (z - viewZoom)))
  return r > WATER_MAX_RADIUS ? null : { z, r }
}

/** `lon,lat;lon,lat;…`, as the water check takes its points, longitudes wrapped into -180..180. */
export const formatPoints = (pts: Pt[]): string => pts.map(([lon, lat]) => `${wrapLon(lon).toFixed(6)},${lat.toFixed(6)}`).join(';')

/** The points of a water check, or null when the string is not a valid list. */
export function parsePoints(s: string): Pt[] | null {
  // Every coordinate written out: Number('') is 0, so '12,' would read as 12,0.
  const pts = s.split(';').map((p) => p.split(',').map((v) => (v.trim() ? Number(v) : NaN)))
  if (!pts.length || pts.length > WATER_MAX_POINTS) return null
  if (pts.some((p) => p.length !== 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || Math.abs(p[0]) > 180 || Math.abs(p[1]) > 85.06)) return null
  return pts as Pt[]
}
