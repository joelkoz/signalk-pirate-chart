// Open-water checks for the sea monster overlay, from a chart set's cached
// source tiles: the same ocean polygons the renderer draws, so the monster
// only surfaces where the chart shows open sea. It reads the cache and never
// fetches. Decoding a few water layers is light enough for the event loop,
// so a check is capped at WATER_MAX_TILES distinct tiles; rendering is not
// done here.
import { MBTiles } from './mbtiles'
import { decodeTile } from './mvt'
import { coastCrossesBox, fullOceanRing, inOcean, oceanRings, type Ring } from './render/geometry'
import { TILE_PX } from './render/constants'
import { latToTileY, lonToTileX, planFromBlocks, tilesAt, type ChartPlan, type TileSet } from './shared/grid'
import { parsePoints, WATER_MAX_RADIUS, WATER_MAX_TILES, waterTiles, type Pt } from './shared/sea-monster'
import type { ChartSet } from './shared/types'

const WATER_LAYER = new Set(['water'])
const RING_CACHE_LIMIT = 200

export class WaterProbe {
  private readonly src: MBTiles
  private readonly plan: ChartPlan
  private readonly rings = new Map<string, Ring[]>()

  constructor(sourceFile: string, cs: Pick<ChartSet, 'blocks' | 'minzoom' | 'maxzoom'>) {
    this.src = new MBTiles(sourceFile, { readonly: true })
    this.plan = planFromBlocks(cs.blocks, cs.minzoom, cs.maxzoom)
  }

  close(): void {
    this.src.close()
  }

  /**
   * Whether the chart shows open sea at `lon, lat` at zoom `z`, with no
   * coastline within `r` world px and the whole box inside the drawn chart.
   */
  isOpen(z: number, [lon, lat]: Pt, r: number): boolean {
    const zp = this.plan.zooms.find((p) => p.z === z)
    if (!zp) return false
    const wx = lonToTileX(lon, z) * TILE_PX, wy = latToTileY(lat, z) * TILE_PX
    const x0 = wx - r, y0 = wy - r, x1 = wx + r, y1 = wy + r
    if (!allIn(zp.render, x0, y0, x1, y1)) return false
    const near: Ring[] = []
    for (let ty = Math.floor(y0 / TILE_PX); ty <= Math.floor(y1 / TILE_PX); ty++)
      for (let tx = Math.floor(x0 / TILE_PX); tx <= Math.floor(x1 / TILE_PX); tx++) near.push(...this.ringsOf(z, tx, ty))
    return !coastCrossesBox(near, x0, y0, x1, y1) && inOcean(this.ringsOf(z, Math.floor(wx / TILE_PX), Math.floor(wy / TILE_PX)), wx, wy)
  }

  private ringsOf(z: number, tx: number, ty: number): Ring[] {
    const key = `${z}/${tx}/${ty}`
    let r = this.rings.get(key)
    if (!r) {
      const data = this.src.getVector(z, tx, ty)
      // An absent source tile is open sea, as the renderer draws it.
      r = data ? oceanRings(decodeTile(data, WATER_LAYER).get('water'), tx, ty) : [fullOceanRing(tx, ty)]
      if (this.rings.size >= RING_CACHE_LIMIT) this.rings.delete(this.rings.keys().next().value as string)
      this.rings.set(key, r)
    }
    return r
  }
}

function allIn(set: TileSet, x0: number, y0: number, x1: number, y1: number): boolean {
  // Off the world's edge is not the chart: TileSet keys a tile past it as one on the next row.
  const n = tilesAt(set.z)
  if (x0 < 0 || y0 < 0 || Math.floor(x1 / TILE_PX) >= n || Math.floor(y1 / TILE_PX) >= n) return false
  for (let ty = Math.floor(y0 / TILE_PX); ty <= Math.floor(y1 / TILE_PX); ty++)
    for (let tx = Math.floor(x0 / TILE_PX); tx <= Math.floor(x1 / TILE_PX); tx++) if (!set.has(tx, ty)) return false
  return true
}

/** The answer to a water check: an HTTP status and its JSON body. */
export interface WaterAnswer {
  status: number
  body: { open: boolean[] } | { error: string }
}

/**
 * Answer `GET /api/chartsets/:id/water?z=&r=&pts=` for the chart set `cs`:
 * which points are open water. Every input is checked, and the tiles it
 * would read counted, before `probe` opens the source tiles (undefined: there
 * are none).
 */
export function answerWater(
  cs: Pick<ChartSet, 'hasChart' | 'state' | 'minzoom' | 'maxzoom'> | undefined,
  query: { z?: unknown; r?: unknown; pts?: unknown },
  probe: () => WaterProbe | undefined
): WaterAnswer {
  if (!cs?.hasChart || cs.state !== 'ready') return { status: 404, body: { error: 'no finished chart' } }
  const z = Number(query.z)
  const r = Number(query.r)
  const pts = parsePoints(typeof query.pts === 'string' ? query.pts : '')
  if (!Number.isInteger(z) || z < cs.minzoom || z > cs.maxzoom) return { status: 400, body: { error: "z is not one of the chart's zooms" } }
  if (!Number.isInteger(r) || r < 1 || r > WATER_MAX_RADIUS) return { status: 400, body: { error: `r must be 1..${WATER_MAX_RADIUS}` } }
  if (!pts) return { status: 400, body: { error: 'pts must be lon,lat;lon,lat;…' } }
  const tiles = waterTiles(z, pts, r).size
  if (tiles > WATER_MAX_TILES) return { status: 400, body: { error: `the points need ${tiles} tiles; at most ${WATER_MAX_TILES}` } }
  const p = probe()
  if (!p) return { status: 404, body: { error: 'no source tiles' } }
  return { status: 200, body: { open: pts.map((pt) => p.isOpen(z, pt, r)) } }
}
