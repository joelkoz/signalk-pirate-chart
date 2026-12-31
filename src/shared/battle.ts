// Ship battles: the rules behind the overlay that now and then lets two ships
// on a pirate chart fire at each other. Pure, so the background runtime
// (web/src/battle.ts), the server's ships route and the tests share them.
import { lonLatToMerc, type ImageBox, type Pt, type Rand } from './sea-monster'

export const BATTLE = {
  /** Wait between battles, ms. */
  minDelayMs: 40_000,
  maxDelayMs: 100_000,
  /** How far apart on screen two ships may be to fight, CSS px. */
  minRangePx: 75,
  maxRangePx: 600,
  /** Keep both ships this far inside the screen, CSS px. */
  marginPx: 50,
  /** The chance that a shot hits. */
  hitChance: 0.35,
  /** Shots before both ships give up. */
  maxShots: 6,
  /** From the muzzle flash of a miss landing to the answering shot, ms. */
  reloadMs: 1_300,
  /** A ball's flight: a fixed part and a part per CSS px of range, ms. */
  flightBaseMs: 500,
  flightPerPxMs: 2.6,
  /** How long a ship that was hit burns, ms. */
  burnMs: 11_000,
  /** How long the last splash is left to settle, ms. */
  settleMs: 1_600,
  /** Where a miss lands, CSS px from the target: clear of the ship's symbol. */
  missMinPx: 40,
  missMaxPx: 62,
  /** The chance that a battle is one of your own boat's, when it has an opponent. */
  selfChance: 0.35,
  /** The chance that both ships are under way, when two such are in range. */
  underWayChance: 0.8,
  /** How often the two ships' positions are read during a battle, ms. */
  pollMs: 3_000
} as const

/** A ship that may take part: `GET /api/ships`. */
export interface Ship {
  id: string
  /** Lon/lat. */
  pos: Pt
  /** Your own boat. */
  self: boolean
  /** Making way, not lying still. */
  moving: boolean
}

/** The answer of `GET /api/ships`. */
export interface ShipsAnswer {
  /** An alarm is active on the server: no battles. */
  quiet: boolean
  ships: Ship[]
}

export interface Shot {
  /** Which of the two ships fires. */
  by: 0 | 1
  /** When it fires, ms from the start of the battle. */
  at: number
  flightMs: number
  hit: boolean
  /** Where a miss lands, CSS px from the target: along the line of fire (beyond the target, never short of it) and to the side. */
  miss: Pt
}

export interface Battle {
  shots: Shot[]
  /** Its length, ms. */
  durationMs: number
}

export const battleDelayMs = (rand: Rand): number => BATTLE.minDelayMs + rand() * (BATTLE.maxDelayMs - BATTLE.minDelayMs)

/**
 * A whole battle, drawn up before the first shot: the ships fire in turn
 * until one is hit (and burns) or `BATTLE.maxShots` have missed.
 */
export function planBattle(rand: Rand, rangePx: number): Battle {
  const flightMs = BATTLE.flightBaseMs + BATTLE.flightPerPxMs * rangePx
  const shots: Shot[] = []
  let by: 0 | 1 = rand() < 0.5 ? 0 : 1
  let at = 0
  for (;;) {
    const hit = rand() < BATTLE.hitChance
    // Never short: at close range that could be behind the guns.
    const angle = (rand() - 0.5) * Math.PI
    const off = BATTLE.missMinPx + rand() * (BATTLE.missMaxPx - BATTLE.missMinPx)
    shots.push({ by, at, flightMs, hit, miss: [Math.cos(angle) * off, Math.sin(angle) * off] })
    if (hit) return { shots, durationMs: at + flightMs + BATTLE.burnMs }
    if (shots.length === BATTLE.maxShots) return { shots, durationMs: at + flightMs + BATTLE.settleMs }
    at += flightMs + BATTLE.reloadMs
    by = by === 0 ? 1 : 0
  }
}

/**
 * Two ships to fight, from ships with their place on screen: both well inside
 * it and within range. Your own boat's battles are picked with
 * `BATTLE.selfChance`, or a busy harbour would hardly ever have one, and
 * likewise ships under way with `BATTLE.underWayChance`, or it would all
 * happen among the boats in a harbour. Null when no two ships will do.
 */
export function pickPair<T extends { self: boolean; moving: boolean; at: Pt }>(rand: Rand, ships: readonly T[], screen: { w: number; h: number }): [T, T] | null {
  const m = BATTLE.marginPx
  const on = ships.filter(({ at: [x, y] }) => x >= m && x <= screen.w - m && y >= m && y <= screen.h - m)
  const pairs: [T, T][] = []
  for (let i = 0; i < on.length; i++)
    for (let j = i + 1; j < on.length; j++) {
      const d = Math.hypot(on[i].at[0] - on[j].at[0], on[i].at[1] - on[j].at[1])
      if (d >= BATTLE.minRangePx && d <= BATTLE.maxRangePx) pairs.push([on[i], on[j]])
    }
  /** The pairs that pass, with chance `p` (always when all do); else those of `rest`. */
  const prefer = (from: [T, T][], pass: (p: [T, T]) => boolean, p: number, rest = from): [T, T][] => {
    const some = from.filter(pass)
    return some.length && (some.length === from.length || rand() < p) ? some : rest
  }
  // Your own boat counts as under way: only its opponent matters.
  const from = prefer(pairs, (p) => p.every((s) => s.moving || s.self), BATTLE.underWayChance)
  const isOwn = (p: [T, T]): boolean => p.some((s) => s.self)
  const pool = prefer(from, isOwn, BATTLE.selfChance, from.filter((p) => !isOwn(p)))
  return pool.length ? pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))] : null
}

/** Lon/lat → CSS px on screen: the inverse of `screenToImage` (sea-monster.ts) after `cssToLonLat`. */
export function lonLatToScreen(box: ImageBox, at: { center: Pt; rotation: number }, screen: { w: number; h: number }, p: Pt): Pt {
  const world = 2 * Math.PI * 6378137
  const css = box.resolution * box.pixelRatio
  const [mx, my] = lonLatToMerc(p)
  let dx = mx - at.center[0]
  dx = (dx - world * Math.round(dx / world)) / css
  const dy = (at.center[1] - my) / css
  const c = Math.cos(at.rotation)
  const s = Math.sin(at.rotation)
  return [screen.w / 2 + c * dx - s * dy, screen.h / 2 + s * dx + c * dy]
}

/** A `[west, south, east, north]` box; `west > east` crosses the antimeridian. */
export type Box = [number, number, number, number]

export function boxContains([w, s, e, n]: Box, [lon, lat]: Pt): boolean {
  if (lat < s || lat > n) return false
  return w <= e ? lon >= w && lon <= e : lon >= w || lon <= e
}

/** The box of a ships request, `west,south,east,north`; null when it is not one. */
export function parseBox(s: unknown): Box | null {
  if (typeof s !== 'string') return null
  const v = s.split(',').map((p) => (p.trim() ? Number(p) : NaN))
  if (v.length !== 4 || !v.every(Number.isFinite)) return null
  const [w, so, e, n] = v
  if (Math.abs(w) > 180 || Math.abs(e) > 180 || Math.abs(so) > 90 || Math.abs(n) > 90 || so > n) return null
  return [w, so, e, n]
}
