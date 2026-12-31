// Drawing a ship battle, all in code: muzzle flash and powder smoke, the ball
// in its arc, the splash of a miss, and the blast, flames and smoke of a hit.
//
// The host draws ships above every overlay, so all of this lies under the two
// ships' symbols (about 48 px across): it starts outside them or rises from
// behind them. Everything is a function of time, with no particles to keep.
// All sizes are CSS px. The image turns with the map, so each effect is drawn
// turned back by the map's rotation: smoke always rises up the screen.
import type { Battle, Shot } from '../../src/shared/battle'
import type { Pt } from '../../src/shared/sea-monster'
import type { Ctx } from './stage'

/** From a ship's middle to its guns. */
const GUNS_PX = 24
/** Your own boat's symbol is larger than an AIS target's, so its fire is too, and its guns further out. */
const SELF_SCALE = 1.45
const TAU = 2 * Math.PI

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x))
/** A fixed pseudo-random number in [0, 1) for particle `i`, property `k`. */
const noise = (i: number, k: number): number => {
  const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453
  return v - Math.floor(v)
}

function disc(ctx: Ctx, x: number, y: number, r: number, fill: string, alpha: number): void {
  if (alpha <= 0.01 || r <= 0) return
  ctx.globalAlpha = Math.min(1, alpha)
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.arc(x, y, r, 0, TAU)
  ctx.fill()
}

/** One puff of smoke: a dark edge under a lighter body. */
function puff(ctx: Ctx, x: number, y: number, r: number, body: string, edge: string, alpha: number): void {
  disc(ctx, x, y, r, edge, alpha)
  disc(ctx, x - r * 0.12, y - r * 0.14, r * 0.84, body, alpha)
}

/** The gun fires towards `dir` (unit vector on screen), `t` ms ago; origin at the ship. */
function muzzle(ctx: Ctx, [dx, dy]: Pt, guns: number, t: number): void {
  const x = dx * guns, y = dy * guns
  const s = t / 1_500
  if (s < 1) {
    for (let i = 0; i < 9; i++) {
      const out = (8 + 34 * noise(i, 1)) * (1 - (1 - s) ** 3)
      const side = (noise(i, 2) - 0.5) * 26 * s
      puff(ctx, x + dx * out - dy * side, y + dy * out + dx * side - 14 * s, 5 + 9 * s * (0.6 + noise(i, 3)), '#efe8d8', '#8d8474', 0.75 * (1 - s))
    }
  }
  const f = t / 170
  if (f < 1) {
    ctx.globalAlpha = 1 - f * f
    for (const [fill, k] of [['#e8731a', 1], ['#ffd65c', 0.62], ['#fffbe6', 0.32]] as const) {
      ctx.fillStyle = fill
      ctx.beginPath()
      // A pointed tongue of fire out of the gun.
      ctx.moveTo(x + dx * 34 * k, y + dy * 34 * k)
      ctx.lineTo(x - dy * 10 * k, y + dx * 10 * k)
      ctx.lineTo(x - dx * 5, y - dy * 5)
      ctx.lineTo(x + dy * 10 * k, y - dx * 10 * k)
      ctx.fill()
    }
  }
}

/** The ball at `p` (0..1) of its flight between two points on screen: an arc, with its shadow on the water. */
function ball(ctx: Ctx, [ax, ay]: Pt, [bx, by]: Pt, p: number): void {
  const range = Math.hypot(bx - ax, by - ay)
  const height = (q: number): number => 4 * q * (1 - q) * Math.min(70, range * 0.24)
  const place = (q: number): Pt => [ax + (bx - ax) * q, ay + (by - ay) * q]
  const [sx, sy] = place(p)
  disc(ctx, sx, sy, 3.4, '#1d2a2e', 0.28)
  for (let i = 5; i > 0; i--) {
    const q = p - i * 0.028
    if (q <= 0) continue
    const [x, y] = place(q)
    disc(ctx, x, y - height(q), 3.4 - i * 0.35, '#8d8474', 0.4 - i * 0.06)
  }
  disc(ctx, sx, sy - height(p), 5, '#17130f', 1)
  disc(ctx, sx - 1.5, sy - height(p) - 1.6, 1.5, '#b9ad97', 0.9)
}

/** The splash of a ball in the water, `t` ms ago; origin where it fell. */
function splash(ctx: Ctx, t: number): void {
  const s = t / 1_500
  if (s >= 1) return
  for (const lag of [0, 0.22]) {
    const q = s - lag
    if (q <= 0) continue
    ctx.globalAlpha = 0.8 * (1 - s)
    ctx.strokeStyle = '#3a5860'
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.ellipse(0, 0, 6 + 32 * q, (6 + 32 * q) * 0.45, 0, 0, TAU)
    ctx.stroke()
  }
  const c = t / 750
  if (c >= 1) return
  // The column of water: drops thrown up that fall back.
  for (let i = 0; i < 16; i++) {
    const x = (noise(i, 4) - 0.5) * 34 * c
    const y = -4 * c * (1 - c) * (16 + 32 * noise(i, 5))
    const r = 2 + 3 * noise(i, 6) * (1 - c * 0.5)
    disc(ctx, x, y, r + 1, '#3a5860', 0.7)
    disc(ctx, x, y, r, '#f4f8f6', 0.95)
  }
}

/** The blast of a hit, `t` ms ago; origin at the ship. */
function blast(ctx: Ctx, t: number): void {
  const s = t / 520
  if (s < 1) {
    const r = 22 + 34 * (1 - (1 - s) ** 3)
    for (const [fill, k] of [['#b8400e', 1], ['#f08a1c', 0.82], ['#ffe07a', 0.6]] as const) {
      ctx.globalAlpha = 1 - s * s
      ctx.fillStyle = fill
      ctx.beginPath()
      for (let i = 0; i < 22; i++) {
        const a = (i / 22) * TAU
        const d = r * k * (i % 2 ? 0.66 : 0.9 + 0.3 * noise(i, 7))
        ctx.lineTo(Math.cos(a) * d, Math.sin(a) * d)
      }
      ctx.fill()
    }
  }
  const w = t / 950
  if (w >= 1) return
  // Splinters of the hull.
  ctx.globalAlpha = 1 - w ** 3
  ctx.strokeStyle = '#4a2c14'
  ctx.lineWidth = 2.4
  for (let i = 0; i < 12; i++) {
    const a = noise(i, 8) * TAU
    const d = 20 + (30 + 40 * noise(i, 9)) * w
    const x = Math.cos(a) * d, y = Math.sin(a) * d * 0.8 - 90 * w * (1 - w)
    const turn = a + w * 9
    ctx.beginPath()
    ctx.moveTo(x - Math.cos(turn) * 4, y - Math.sin(turn) * 4)
    ctx.lineTo(x + Math.cos(turn) * 4, y + Math.sin(turn) * 4)
    ctx.stroke()
  }
}

/** One tongue of flame: a drop shape on (x, y), `h` high, leaning by `lean`. */
function tongue(ctx: Ctx, x: number, y: number, w: number, h: number, lean: number, fill: string): void {
  ctx.fillStyle = fill
  ctx.beginPath()
  ctx.moveTo(x + lean, y - h)
  ctx.bezierCurveTo(x + w * 0.35, y - h * 0.6, x + w, y - h * 0.3, x + w * 0.55, y)
  ctx.quadraticCurveTo(x, y + w * 0.5, x - w * 0.55, y)
  ctx.bezierCurveTo(x - w, y - h * 0.3, x - w * 0.3, y - h * 0.55, x + lean, y - h)
  ctx.fill()
}

/** A ship on fire, `t` of `duration` ms after the hit; origin at the ship. */
function burning(ctx: Ctx, t: number, duration: number): void {
  const lifeMs = 3_000
  // The fire dies down as the last puff leaves, and that one drifts off.
  const strength = Math.min(clamp01(t / 700), clamp01((duration - lifeMs + 600 - t) / 2_000))
  const every = 150
  // Smoke behind the flames: puffs leave the ship one after another, the
  // oldest (highest, thinnest) drawn first. None leave in the last lifetime.
  for (let i = Math.max(0, Math.ceil((t - lifeMs) / every)); i * every <= Math.min(t, duration - lifeMs); i++) {
    const age = (t - i * every) / lifeMs
    const x = (noise(i, 10) - 0.5) * 22 + 30 * age * age + Math.sin(age * 5 + i) * 5 * age
    const shade = noise(i, 11) < 0.5
    puff(ctx, x, -14 - 118 * age, 8 + 19 * age, shade ? '#5b544b' : '#6f675c', '#2e2924', 0.72 * clamp01(age * 8) * (1 - age) ** 0.8)
  }
  if (strength <= 0) return
  ctx.globalAlpha = 0.95 * clamp01(strength * 2)
  // Flames wide enough to lick out on both sides of the symbol, highest in the middle.
  for (const [fill, k] of [['#b8400e', 1], ['#f08a1c', 0.72], ['#ffe07a', 0.42]] as const) {
    for (let i = 0; i < 7; i++) {
      const x = (i - 3) * 8.5
      const flick = 0.78 + 0.22 * Math.sin(t / 85 + i * 2.1) + 0.14 * Math.sin(t / 47 + i * 4.3)
      const h = (52 - Math.abs(i - 3) * 8) * flick * k * strength
      tongue(ctx, x, 12 - Math.abs(i - 3) * 2, 11 * (0.5 + 0.5 * k), h, Math.sin(t / 130 + i) * 5 * k, fill)
    }
  }
}

function drawShot(ctx: Ctx, battle: Battle, shot: Shot, ships: [Pt, Pt], self: [boolean, boolean], t: number, last: boolean): void {
  const from = ships[shot.by]
  const target = ships[shot.by === 0 ? 1 : 0]
  const range = Math.hypot(target[0] - from[0], target[1] - from[1]) || 1
  const ux = (target[0] - from[0]) / range, uy = (target[1] - from[1]) / range
  const [along, side] = shot.miss
  const aim: Pt = shot.hit ? target : [target[0] + ux * along - uy * side, target[1] + uy * along + ux * side]
  const d = Math.hypot(aim[0] - from[0], aim[1] - from[1]) || 1
  const dir: Pt = [(aim[0] - from[0]) / d, (aim[1] - from[1]) / d]
  const at = ([x, y]: Pt, draw: () => void): void => {
    ctx.save()
    ctx.translate(x, y)
    draw()
    ctx.restore()
  }
  const guns = GUNS_PX * (self[shot.by] ? SELF_SCALE : 1)
  at(from, () => muzzle(ctx, dir, guns, t))
  const landed = t - shot.flightMs
  if (landed < 0) {
    ball(ctx, [from[0] + dir[0] * guns, from[1] + dir[1] * guns], aim, t / shot.flightMs)
  } else if (!shot.hit) {
    at(aim, () => splash(ctx, landed))
  } else if (last) {
    at(target, () => {
      if (self[shot.by === 0 ? 1 : 0]) ctx.scale(SELF_SCALE, SELF_SCALE)
      burning(ctx, landed, battle.durationMs - shot.at - shot.flightMs)
      blast(ctx, landed)
    })
  }
}

/**
 * One frame of a battle, `t` ms after it began, on a transparent canvas; the
 * two ships in the image's CSS px, the map turned by `rotation` (radians
 * clockwise). `self` says which of the two is your own boat.
 */
export function drawBattle(ctx: Ctx, battle: Battle, ships: [Pt, Pt], self: [boolean, boolean], t: number, rotation: number): void {
  // Draw as on screen: turn everything back about the first ship.
  const [ox, oy] = ships[0]
  const c = Math.cos(rotation), s = Math.sin(rotation)
  const dx = ships[1][0] - ox, dy = ships[1][1] - oy
  const onScreen: [Pt, Pt] = [[0, 0], [c * dx - s * dy, s * dx + c * dy]]
  ctx.translate(ox, oy)
  ctx.rotate(-rotation)
  battle.shots.forEach((shot, i) => {
    if (t >= shot.at) drawShot(ctx, battle, shot, onScreen, self, t - shot.at, i === battle.shots.length - 1)
  })
}
