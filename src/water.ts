// Open-water checks for the sea monster overlay, from a chart set's cached
// source tiles: the same ocean polygons the renderer draws, so the monster
// only surfaces where the chart shows open sea. It reads the cache and never
// fetches. Decoding a few water layers is light enough for the event loop;
// rendering is not done here.
import { MBTiles } from './mbtiles'
import { decodeTile } from './mvt'
import { coastInBox, fullOceanRing, inOcean, oceanRings, type Ring } from './render/geometry'
import { TILE_PX } from './render/constants'
import { latToTileY, lonToTileX, planFromBlocks, type ChartPlan, type TileSet } from './shared/grid'
import type { Pt } from './shared/sea-monster'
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
    return !coastInBox(near, x0, y0, x1, y1) && inOcean(this.ringsOf(z, Math.floor(wx / TILE_PX), Math.floor(wy / TILE_PX)), wx, wy)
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
  for (let ty = Math.floor(y0 / TILE_PX); ty <= Math.floor(y1 / TILE_PX); ty++)
    for (let tx = Math.floor(x0 / TILE_PX); tx <= Math.floor(x1 / TILE_PX); tx++) if (!set.has(tx, ty)) return false
  return true
}
