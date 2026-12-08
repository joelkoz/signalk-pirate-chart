// Drawing the pirate compass from its painted pictures: the rose
// (assets/compass-rose.webp), a watercolour 16-point rose in a knotted rope
// ring with the skull and crossbones at its heart, and the pirate over it
// (assets/compass-pirate.webp), a skull in a tricorn above a cutlass. North is
// up in the rose picture; sizes are CSS px.
import { PIRATE_ART, pirateSize, ROSE_ART } from '../../src/shared/compass'
import PIRATE_URL from '../../assets/compass-pirate.webp?url'
import ROSE_URL from '../../assets/compass-rose.webp?url'

type Ctx = OffscreenCanvasRenderingContext2D

export interface CompassArt {
  rose: ImageBitmap
  pirate: ImageBitmap
}

async function bitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${url}: ${res.status}`)
  return createImageBitmap(await res.blob())
}

/** Fetch and decode both pictures once. */
export async function loadCompassArt(): Promise<CompassArt> {
  const [rose, pirate] = await Promise.all([bitmap(ROSE_URL), bitmap(PIRATE_URL)])
  if (pirate.width !== PIRATE_ART.width || rose.width !== ROSE_ART.size) console.warn('compass: picture sizes differ from the catalog')
  return { rose, pirate }
}

/** A soft shadow, so the pictures read over any chart. */
function shadow(ctx: Ctx, R: number): void {
  ctx.shadowColor = 'rgba(20,12,4,0.45)'
  ctx.shadowBlur = R * 0.14
  ctx.shadowOffsetX = R * 0.03
  ctx.shadowOffsetY = R * 0.05
  ctx.imageSmoothingQuality = 'high'
}

/** Draw the rose centred on (0, 0), its rope ring at radius R. */
export function drawRose(ctx: Ctx, art: CompassArt, R: number): void {
  const side = (R * ROSE_ART.size) / ROSE_ART.ringPx
  ctx.save()
  shadow(ctx, R)
  ctx.drawImage(art.rose, -side / 2, -side / 2, side, side)
  ctx.restore()
}

/** Draw the pirate centred on (0, 0), sized for a rose of radius R. */
export function drawPirate(ctx: Ctx, art: CompassArt, R: number): void {
  const { w, h } = pirateSize(R)
  ctx.save()
  shadow(ctx, R)
  ctx.drawImage(art.pirate, -w / 2, -h / 2, w, h)
  ctx.restore()
}
