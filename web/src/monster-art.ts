// Drawing a surfacing from the painted monster pictures (assets/monsters).
// Each picture is split at its water line: the body above it rises out of the
// sea, clipped at the line so it emerges rather than fades in, with a gentle
// bob and rock; the painted water below it stays put and fades in. A monster
// rises in its surfacing pose (and its burst pose), then its swimming,
// pre-dive and diving poses, each change a quick cut; it faces
// one way for the whole surfacing. The ripple rings are drawn here too. All sizes are CSS px; the caller scales for pixel ratio.
//
// The image is north-up and the host turns it with the map, so on a rotated
// map the monster is drawn turned back by the map's rotation: it stays upright
// on screen, its water line level, like the compass's pirate.
import { MONSTER_ART, pointAt, type PoseWeights, type MonsterKind, type MonsterLook, type MonsterPose, type Path, type Phase, type Pt } from '../../src/shared/sea-monster'

type Ctx = OffscreenCanvasRenderingContext2D

/** The decoded pictures, by file name. */
export type MonsterImages = ReadonlyMap<string, ImageBitmap>

const WATER = 'rgba(58,88,96,'
/** Image px of body drawn below the water line, hidden by the painted water. */
const SEAM_PX = 10

// Vite turns each picture into a hashed asset URL in the web app build.
const URLS = import.meta.glob('../../assets/monsters/*.webp', { eager: true, query: '?url', import: 'default' }) as Record<string, string>

/** Fetch and decode the given pictures. Rejects if any is missing. */
export async function loadMonsterImages(files: string[]): Promise<MonsterImages> {
  const byName = new Map(Object.entries(URLS).map(([path, url]) => [path.replace(/^.*\/|\.webp$/g, ''), url]))
  const images = await Promise.all(
    files.map(async (file) => {
      const url = byName.get(file)
      if (!url) throw new Error(`no picture for ${file}`)
      const res = await fetch(url)
      if (!res.ok) throw new Error(`${url}: ${res.status}`)
      return [file, await createImageBitmap(await res.blob())] as const
    })
  )
  return new Map(images)
}

function ripple(ctx: Ctx, [x, y]: Pt, p: number, size: number): void {
  for (const lag of [0, 0.28]) {
    const q = p - lag
    if (q <= 0 || q >= 1) continue
    const r = size * (0.08 + 0.42 * q)
    ctx.strokeStyle = `${WATER}${((1 - q) * 0.78).toFixed(3)})`
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.ellipse(x, y, r, r * 0.45, 0, 0, 2 * Math.PI)
    ctx.stroke()
  }
}

/**
 * The body of one pose: everything above its water line (local y = 0),
 * sunk while it rises (`rise` 0..1).
 * `bob` (px) and `rock` (radians) keep it alive while it is up.
 */
function body(ctx: Ctx, img: ImageBitmap, p: MonsterPose, scale: number, opacity: number, rise: number, bob: number, rock: number): void {
  if (opacity <= 0.01) return
  const w = p.width * scale, h = p.height * scale, wl = p.waterline * scale
  // The body runs a little past the water line, under the painted water, so
  // the bob never opens a gap between them.
  const under = Math.min(SEAM_PX, p.height - p.waterline)
  ctx.save()
  ctx.globalAlpha = opacity
  ctx.beginPath()
  ctx.rect(-w, -3 * h, 2 * w, 3 * h + under * scale)
  ctx.clip()
  ctx.translate(0, (1 - rise) * wl * 0.9 - bob)
  ctx.rotate(rock)
  ctx.drawImage(img, 0, 0, p.width, p.waterline + under, -w / 2, -wl, w, wl + under * scale)
  ctx.restore()
}

/** The painted water of one pose, below its water line. */
function water(ctx: Ctx, img: ImageBitmap, p: MonsterPose, scale: number, opacity: number): void {
  if (opacity <= 0.01) return
  const w = p.width * scale, h = p.height * scale, wl = p.waterline * scale
  ctx.save()
  ctx.globalAlpha = opacity
  ctx.drawImage(img, 0, p.waterline, p.width, p.height - p.waterline, -w / 2, 0, w, h - wl)
  ctx.restore()
}

/** Each pose of a look with its weight, from the pose weights of a moment. */
function weighted(look: MonsterLook, k: PoseWeights): [MonsterPose, number][] {
  const appear = look.appear ? k.appear : 0
  const burst = look.burst ? k.burst : 0
  const predive = look.predive ? k.predive : 0
  const sink = look.sink ? k.sink : 0
  const all: [MonsterPose | undefined, number][] = [
    [look.appear, appear],
    [look.burst, burst],
    [look.rest, 1 - appear - burst - predive - sink],
    [look.predive, predive],
    [look.sink, sink]
  ]
  return all.filter((e): e is [MonsterPose, number] => e[0] !== undefined && e[1] > 0)
}

/** How a surfacing lies on screen. */
export interface Orientation {
  /** 1 to face right on screen as drawn, -1 mirrored; one way for the whole surfacing (`facingOf`). */
  facing: 1 | -1
  /** The map rotation of the image being drawn, radians clockwise. */
  rotation: number
}

/** One frame of a surfacing, on a transparent canvas; `path` in the image's CSS px. */
export function drawMonster(
  ctx: Ctx,
  images: MonsterImages,
  kind: MonsterKind,
  look: MonsterLook,
  path: Path,
  phase: Phase,
  timeMs: number,
  { facing, rotation }: Orientation
): void {
  const art = MONSTER_ART[kind]
  const [x, y] = pointAt(path, phase.s)
  // The pictures face right; mirror them to swim left, for the whole surfacing.
  const dir = facing
  const fade = Math.min(1, phase.rise * 1.3)
  const bob = Math.sin(timeMs / 700) * 2 * phase.rise
  const rock = Math.sin(timeMs / 1100) * 0.035 * phase.rise
  const bodies = weighted(look, phase)
  const waters = weighted(look, phase.water)
  ctx.save()
  ctx.translate(x, y)
  // Upright on screen once the host turns the image by the map's rotation.
  ctx.rotate(-rotation)
  ctx.scale(dir, 1)
  // The rings spread under the visible body of the poses showing now, so
  // they move with it and sit under a diving tail, not beside it.
  let bodyX = 0
  for (const [p, weight] of bodies) bodyX += weight * (p.bodyX - p.width / 2) * (art.widthPx / p.width)
  for (const r of phase.ripples) ripple(ctx, [bodyX, 0], r.p, art.widthPx)
  for (const [p, weight] of bodies) {
    const img = images.get(p.file)
    if (img) body(ctx, img, p, art.widthPx / p.width, fade * weight, phase.rise, bob, rock)
  }
  const sea = fade * Math.min(1, phase.rise * 1.5)
  for (const [p, weight] of waters) {
    const img = images.get(p.file)
    if (img) water(ctx, img, p, art.widthPx / p.width, sea * weight)
  }
  ctx.restore()
}
