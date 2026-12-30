// Where a chart set is really drawn: its blocks, which can be any shape with
// gaps, not the box around them (`bounds`).
import { latToTileY, lonToTileX, renderSet, tileXToLon, tileYToLat, type TileSet } from './grid'
import { boundsOverlap, wrapLon, type Pt } from './sea-monster'
import type { ChartSet } from './types'

type Area = Pick<ChartSet, 'blocks' | 'snapZoom' | 'minzoom' | 'maxzoom'>

/** The tiles the chart shows in a view at `viewZoom`: from snapZoom on, always its blocks. */
function drawnTiles(cs: Area, viewZoom: number): TileSet {
  const z = Math.max(cs.minzoom, Math.min(cs.maxzoom, Math.round(viewZoom)))
  return renderSet(cs.blocks, cs.snapZoom, Math.min(z, cs.snapZoom))
}

/** A test of whether the chart is drawn at a lon/lat, in a view at `viewZoom`. */
export function drawnAt(cs: Area, viewZoom: number): (p: Pt) => boolean {
  const tiles = drawnTiles(cs, viewZoom)
  return ([lon, lat]) => tiles.has(Math.floor(lonToTileX(wrapLon(lon), tiles.z)), Math.floor(latToTileY(lat, tiles.z)))
}

/** Whether any of the chart is drawn inside a view: its `[west, south, east, north]` box and zoom. */
export function drawnIn(cs: Area, viewZoom: number, view: [number, number, number, number]): boolean {
  const tiles = drawnTiles(cs, viewZoom)
  for (const [x, y] of tiles)
    if (boundsOverlap([tileXToLon(x, tiles.z), tileYToLat(y + 1, tiles.z), tileXToLon(x + 1, tiles.z), tileYToLat(y, tiles.z)], view)) return true
  return false
}
