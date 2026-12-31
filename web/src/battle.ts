// The ship battle act of the pirate stage (web/src/stage.ts): two ships shown
// on a pirate chart fire at each other in turn until one is hit and burns, or
// both give up. The whole battle is planned before the first shot (planBattle);
// while it plays, the two ships' positions are read again every few seconds,
// so the fire stays with the ship. The server says which ships may take part.
import { BATTLE, battleDelayMs, lonLatToScreen, pickPair, planBattle, type Battle, type Ship } from '../../src/shared/battle'
import { drawnAt } from '../../src/shared/coverage'
import { lonLatToCss, type Pt } from '../../src/shared/sea-monster'
import type { ChartSet } from '../../src/shared/types'
import { listShips } from './api'
import { drawBattle } from './battle-art'
import type { Act, Scene, Stage } from './stage'

/** A test of whether any of these charts is drawn at a lon/lat, in a view at `zoom`. */
function onCharts(charts: readonly ChartSet[], zoom: number): (p: Pt) => boolean {
  const drawn = charts.map((cs) => drawnAt(cs, zoom))
  return (p) => drawn.some((on) => on(p))
}

function sceneOf(stage: Stage, pair: [Ship, Ship], battle: Battle): Scene {
  const ids = pair.map((s) => s.id)
  let pos: [Pt, Pt] = [pair[0].pos, pair[1].pos]
  let begun = 0
  let ended = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const follow = (): void => {
    timer = setTimeout(async () => {
      const req = stage.request()
      try {
        if (req) {
          const { quiet, ships } = await listShips(req.bounds, ids)
          const now = ids.map((id) => ships.find((s) => s.id === id)?.pos)
          // An alarm, or a ship gone (out of view, or no longer fit to fight): stop at once.
          if (quiet || !now[0] || !now[1]) ended = true
          else {
            // Likewise a ship off the charts shown now: it sailed off, or its chart was hidden.
            const on = onCharts(await stage.shownCharts(req, { fresh: false }), req.zoom)
            if (on(now[0]) && on(now[1])) pos = [now[0], now[1]]
            else ended = true
          }
        }
      } catch (e) {
        // Without the server's word that all is well, no battle.
        console.debug('battle: ships not read', e)
        ended = true
      }
      if (!ended) follow()
    }, BATTLE.pollMs)
  }

  return {
    start: (now) => {
      begun = now
      follow()
    },
    over: (now) => ended || now - begun >= battle.durationMs,
    draw: (ctx, box, rotation, now) => drawBattle(ctx, battle, [lonLatToCss(box, pos[0]), lonLatToCss(box, pos[1])], [pair[0].self, pair[1].self], now - begun, rotation),
    stop: () => {
      ended = true
      clearTimeout(timer)
    }
  }
}

async function plan(stage: Stage): Promise<Scene | undefined> {
  const req = stage.request()
  if (!req) return undefined
  const charts = await stage.shownCharts(req)
  if (!charts.length) return undefined
  const { quiet, ships } = await listShips(req.bounds)
  // The view moved away meanwhile: skip this turn.
  if (quiet || stage.request() !== req) return undefined
  const view = stage.viewOf(req)
  const screen = stage.screen(req)
  // Only where a pirate chart is drawn: never on the charts beside it, or in its gaps.
  const on = onCharts(charts, req.zoom)
  const placed = ships.filter((s) => on(s.pos)).map((s) => ({ ...s, at: lonLatToScreen(req, view, screen, s.pos) }))
  const pair = pickPair(Math.random, placed, screen)
  if (!pair) return undefined
  const [a, b] = pair
  return sceneOf(stage, pair, planBattle(Math.random, Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1])))
}

export const battleAct: Act = { delayMs: () => battleDelayMs(Math.random), plan }
