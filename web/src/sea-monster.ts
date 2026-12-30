// The sea monster act of the pirate stage (web/src/stage.ts). Every 30 to 90
// seconds, while a pirate chart is shown, a sea serpent, a kraken, a whale or
// a shark surfaces in its open water, swims a short curved path and sinks
// again. A look's pictures load the first time it surfaces.
//
// The path is picked on screen, so it stays on screen at any rotation, and the
// monster is drawn turned back by the rotation, so it swims upright.
import type { OverlayRequestEvent } from 'signalk-plotterext-bus/extension'
import {
  MONSTER,
  cssToLonLat,
  facingOf,
  facingNow,
  formatPoints,
  lonLatToCss,
  lookPoses,
  nextDelayMs,
  phaseAt,
  pickKind,
  pickLook,
  randomPath,
  samplePath,
  screenToImage,
  viewShiftPx,
  waterQuery,
  waterTiles,
  WATER_MAX_TILES,
  type MonsterKind,
  type MonsterLook,
  type Path,
  type ViewAt
} from '../../src/shared/sea-monster'
import type { ChartSet } from '../../src/shared/types'
import { checkWater } from './api'
import { drawMonster, loadMonsterImages } from './monster-art'
import type { Act, Scene, Stage } from './stage'

interface Surfacing {
  kind: MonsterKind
  look: MonsterLook
  /** Lon/lat, so it stays put on the map while the view moves. */
  path: Path
  /** Which way it faces on screen; turns only when a head-up turn turns its path around. */
  facing: 1 | -1
}

/** The pictures loaded so far, by file name. */
const images = new Map<string, ImageBitmap>()

function sceneOf(surfacing: Surfacing): Scene {
  let begun = 0
  return {
    start: (now) => void (begun = now),
    over: (now) => now - begun >= MONSTER.durationMs,
    draw: (ctx, box, rotation, now) => {
      const css = surfacing.path.map((p) => lonLatToCss(box, p)) as Path
      // A head-up turn mid-surfacing can turn the path around on screen.
      surfacing.facing = facingNow(surfacing.facing, css, rotation)
      drawMonster(ctx, images, surfacing.kind, surfacing.look, css, phaseAt((now - begun) / MONSTER.durationMs), now, {
        facing: surfacing.facing,
        rotation
      })
    }
  }
}

/** Load the pictures of a look that are not loaded yet; false if they cannot be had (tried again next time). */
async function haveLook(look: MonsterLook): Promise<boolean> {
  const missing = [...new Set(lookPoses(look).map((p) => p.file))].filter((f) => !images.has(f))
  if (!missing.length) return true
  try {
    for (const [file, img] of await loadMonsterImages(missing)) images.set(file, img)
    return true
  } catch (e) {
    console.warn('sea-monster: pictures not loaded', e)
    return false
  }
}

/**
 * Plan a surfacing for the view as it is now. Planning waits on the server
 * (the chart sets, the water check) and on pictures; if the view moves away
 * meanwhile (a new request, or a shift of `MONSTER.planShiftPx`), the paths
 * were picked for a screen that is no longer there, so it plans once more for
 * the new view, and otherwise skips this turn. A smaller shift keeps the
 * plan: following the vessel moves the view every second or so, and a server
 * slower than that would never get a monster.
 */
async function plan(stage: Stage): Promise<Scene | undefined> {
  for (let tries = 0; tries < 2; tries++) {
    const req = stage.request()
    if (!req) return undefined
    const [cs] = await stage.shownCharts(req)
    // The chart was picked for the old view.
    if (stage.request() !== req) continue
    // As it is after that wait: the paths are picked from here on.
    const view = stage.viewOf(req)
    const screen = stage.screen(req)
    const planned = await planFor(req, view, screen, cs)
    const css = req.resolution * req.pixelRatio
    if (stage.request() === req && viewShiftPx(view, stage.viewOf(req), screen, css) < MONSTER.planShiftPx) return planned && sceneOf(planned)
  }
  return undefined
}

/**
 * Plan a surfacing: a few random paths on screen, one water check for all
 * their points, and the first path that is open sea all along. Undefined
 * when there is nowhere to surface.
 */
async function planFor(req: OverlayRequestEvent, at: ViewAt, screen: { w: number; h: number }, cs: ChartSet | undefined): Promise<Surfacing | undefined> {
  if (!cs) return undefined
  const q = waterQuery(req.zoom, cs.minzoom, cs.maxzoom)
  if (!q) return undefined
  // The image is padded beyond the screen and, on a rotated map, is the
  // north-up box around it: pick the path on the screen itself, then turn it
  // into the image.
  const box = { extent: req.extent, resolution: req.resolution, pixelRatio: req.pixelRatio }
  // The screen as it is now: moved and turned since the request, maybe.
  const view = { ...box, rotation: at.rotation }
  const onScreen: Path[] = []
  const paths: Path[] = []
  for (let i = 0; i < MONSTER.candidates; i++) {
    const p = randomPath(Math.random, screen.w, screen.h)
    if (!p) continue
    onScreen.push(p)
    paths.push(p.map((pt) => cssToLonLat(box, screenToImage(view, screen, pt, at.center))) as Path)
  }
  // Sample in lon/lat: near enough at these distances. The server reads at
  // most WATER_MAX_TILES tiles per check: drop candidates until it fits.
  let pts = paths.flatMap((p) => samplePath(p))
  while (paths.length && waterTiles(q.z, pts, q.r).size > WATER_MAX_TILES) {
    paths.pop()
    onScreen.pop()
    pts = paths.flatMap((p) => samplePath(p))
  }
  if (!paths.length) return undefined
  const { open } = await checkWater(cs.id, q.z, q.r, formatPoints(pts))
  const n = MONSTER.samples
  const i = paths.findIndex((_, j) => open.slice(j * n, (j + 1) * n).every(Boolean))
  if (i < 0) return undefined
  const kind = pickKind(Math.random)
  const look = pickLook(Math.random, kind)
  if (!(await haveLook(look))) return undefined
  return { kind, look, path: paths[i], facing: facingOf(onScreen[i]) }
}

export const monsterAct: Act = { delayMs: () => nextDelayMs(Math.random), plan }
