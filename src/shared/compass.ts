// The pirate compass overlay: a compass rose that sits in a corner of the
// screen and turns with the chart. The host asks for a north-up image of the
// box around the (possibly rotated) view and turns that image with the map, so
// the rose is drawn north-up where the screen's corner falls in the image; the
// host's own rotation then keeps its N pointing north. Above it a pirate (tricorn,
// skull and cutlass) stays upright on screen: it is drawn turned back by the
// map's rotation. Pure maths, shared by the overlay runtime and the tests.

/** How the rose sits on screen, in CSS px. */
export const COMPASS = {
  /** Radius of the rose's outer ring. */
  radius: 76,
  /** Centre of the rose from the screen's left edge. */
  insetX: 108,
  /** Centre of the rose from the screen's bottom edge (clear of a scale line). */
  insetY: 132,
  /** The pirate's width, as a share of the rose's radius. */
  pirateWidth: 1.6,
  /** How far the pirate's bottom (the cutlass) comes down over the rope, as a share of the radius. */
  pirateOverlap: 0.08,
  /** A view change that moves the rose less than this (CSS px) sends no new frame. */
  followPx: 2,
  /** …and turns the map less than this (radians), so the pirate stays upright to within it. */
  followRad: (0.5 * Math.PI) / 180
} as const

/**
 * The painted rose, assets/compass-rose.webp: a square picture, north up,
 * centred on the dial. `ringPx` is the rope ring's outer radius in picture px.
 */
export const ROSE_ART = { file: 'compass-rose.webp', size: 384, ringPx: 190 } as const

/** The pirate over the rose, assets/compass-pirate.webp: tricorn, skull with an eye patch, cutlass. */
export const PIRATE_ART = { file: 'compass-pirate.webp', width: 512, height: 399 } as const

/** The pirate's size on screen, in CSS px. */
export function pirateSize(r: number = COMPASS.radius): Size {
  const w = r * COMPASS.pirateWidth
  return { w, h: (w * PIRATE_ART.height) / PIRATE_ART.width }
}

/**
 * How much a host pads the view in the image it asks for: a share of the
 * view's box per side, but at least how far a corner swings over the rotation
 * that earns a new image. Freeboard-SK uses 10 % and 5°; on a host that pads
 * differently the rose sits a little off its corner, never off the image.
 */
export const HOST_PAD = { share: 0.1, swingRad: (5 * Math.PI) / 180 } as const

/** The overlay request fields the geometry reads. */
export interface CompassView {
  /** North-up box `[minX, minY, maxX, maxY]` in EPSG:3857 metres. */
  extent: [number, number, number, number]
  /** Metres per image pixel. */
  resolution: number
  /** Image pixels per CSS pixel. */
  pixelRatio: number
  /** Map rotation in radians, as the host reports it. */
  rotation: number
}

/** Screen size in CSS px. */
export interface Size {
  w: number
  h: number
}

/** Below this |cos 2θ| a rotated box no longer tells width from height (near 45°). */
const ILL_CONDITIONED = 0.2

/**
 * The size of the screen, worked out from the image the host asked for: take
 * off the host's padding, then undo the rotation, which made the box around
 * the screen bigger. Near 45° the box shows only width + height, so the split
 * comes from `aspect` (width / height, from an earlier, clearer request).
 */
export function screenSize(v: CompassView, aspect = 16 / 10): Size {
  const css = v.resolution * v.pixelRatio
  const ex = (v.extent[2] - v.extent[0]) / css
  const ey = (v.extent[3] - v.extent[1]) / css
  // The padded size is box + 2·pad(box); pad shrinks with the box, so this settles fast.
  let bw = ex / (1 + 2 * HOST_PAD.share)
  let bh = ey / (1 + 2 * HOST_PAD.share)
  for (let i = 0; i < 30; i++) {
    const swing = 0.5 * Math.hypot(bw, bh) * Math.sin(HOST_PAD.swingRad)
    bw = ex - 2 * Math.max(HOST_PAD.share * bw, swing)
    bh = ey - 2 * Math.max(HOST_PAD.share * bh, swing)
  }
  const c = Math.abs(Math.cos(v.rotation))
  const s = Math.abs(Math.sin(v.rotation))
  const det = c * c - s * s
  if (Math.abs(det) >= ILL_CONDITIONED) {
    const w = (bw * c - bh * s) / det
    const h = (bh * c - bw * s) / det
    if (w > 0 && h > 0) return { w, h }
  }
  const sum = (bw + bh) / (c + s)
  const h = sum / (1 + aspect)
  return { w: sum - h, h }
}

/** Whether `screenSize` read the width and height from the box itself (not from `aspect`). */
export const clearAspect = (rotation: number): boolean => Math.abs(Math.cos(2 * rotation)) >= ILL_CONDITIONED

/** Earth radius of EPSG:3857, in metres. */
const EARTH_RADIUS = 6378137
/** Width of one world in EPSG:3857 metres. */
const WORLD_WIDTH = 2 * Math.PI * EARTH_RADIUS

/** A `[lon, lat]` point (degrees) in EPSG:3857 metres, as the host's map uses them. */
export function mercator([lon, lat]: [number, number]): [number, number] {
  return [(lon * Math.PI * EARTH_RADIUS) / 180, EARTH_RADIUS * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))]
}

/**
 * How far, in screen CSS px, a pan can move the view before the host asks for
 * a new image: its padding, as `screenSize` takes it off, turned into screen
 * axes. Inside it the host just moves the last image with the chart.
 */
export function panMargin(screen: Size, rotation: number): Size {
  const c = Math.abs(Math.cos(rotation))
  const s = Math.abs(Math.sin(rotation))
  const bw = screen.w * c + screen.h * s
  const bh = screen.w * s + screen.h * c
  const swing = 0.5 * Math.hypot(bw, bh) * Math.sin(HOST_PAD.swingRad)
  const px = Math.max(HOST_PAD.share * bw, swing)
  const py = Math.max(HOST_PAD.share * bh, swing)
  return { w: px * c + py * s, h: px * s + py * c }
}

/**
 * How much further in the rose sits on a rotated map, in screen CSS px, on a
 * host whose `map.view` carries no rotation. The host asks for a new image
 * only once the rotation has moved more than 5°, so until then the image
 * turns with the map and the rose swings about the screen's centre: by its
 * distance from the centre times sin 5°. Whatever of that swing the rose's own
 * inset does not already cover moves it in, so it stays whole on screen.
 */
export function turnInset(screen: Size, r: number = COMPASS.radius): Size {
  const s = Math.sin(HOST_PAD.swingRad)
  const dx = screen.w / 2 - COMPASS.insetX
  const dy = screen.h / 2 - COMPASS.insetY
  // Room the rose already has to the left and bottom edges.
  const roomX = COMPASS.insetX - r
  const roomY = COMPASS.insetY - r
  return { w: Math.max(0, Math.abs(dy) * s - roomX), h: Math.max(0, Math.abs(dx) * s - roomY) }
}

/** Where the view is now, when that is not where the image was asked for. */
export interface RoseOptions {
  /**
   * The view's centre now, in EPSG:3857 metres (from the host's `map.view`
   * event); by default the image's centre, where the view was when the host
   * asked for it.
   */
  center?: [number, number]
  /**
   * Set when the view's centre cannot be followed: the rose then sits further
   * in by the host's pan margin, so a pan the host answers by moving the last
   * image cannot carry it off screen.
   */
  panMargin?: boolean
  /**
   * Set when the host reports the map's rotation in `map.view` and `v.rotation`
   * is the rotation now: each settled turn then brings a frame drawn for it,
   * so the rose needs no turn inset and sits exactly on its corner.
   */
  followsTurn?: boolean
}

/**
 * Where, in the image's CSS px (x right, y down, north up), the rose's centre
 * goes: `insetX` from the screen's left edge and `insetY` from its bottom.
 * The screen's centre is the view's centre (the image's centre unless
 * `center` says otherwise); a screen offset turns by the map rotation into the
 * north-up image. `v.rotation` may be the map's rotation now, not the
 * request's: the image is north-up whatever it was asked at. Kept inside the
 * image, so the rose is always drawn whole.
 */
export function rosePosition(v: CompassView, screen: Size, r: number = COMPASS.radius, opts: RoseOptions = {}): [number, number] {
  const css = v.resolution * v.pixelRatio
  const ex = (v.extent[2] - v.extent[0]) / css
  const ey = (v.extent[3] - v.extent[1]) / css
  // The view's centre from the image's centre, in image px (y down); x taken
  // the short way round the world.
  let sx = 0
  let sy = 0
  if (opts.center) {
    const dx = opts.center[0] - (v.extent[0] + v.extent[2]) / 2
    sx = (dx - WORLD_WIDTH * Math.round(dx / WORLD_WIDTH)) / css
    sy = -(opts.center[1] - (v.extent[1] + v.extent[3]) / 2) / css
  }
  // The pan margin already covers a turn's swing; without it, a rotated map
  // (head-up) can turn under the host's threshold with no new image.
  let margin: Size = { w: 0, h: 0 }
  if (opts.panMargin) margin = panMargin(screen, v.rotation)
  else if (v.rotation !== 0 && !opts.followsTurn) margin = turnInset(screen, r)
  // Screen offset from the centre, y up (map convention).
  const dx = -screen.w / 2 + COMPASS.insetX + margin.w
  const dy = -(screen.h / 2 - COMPASS.insetY - margin.h)
  const cos = Math.cos(v.rotation)
  const sin = Math.sin(v.rotation)
  const mx = dx * cos - dy * sin
  const my = dx * sin + dy * cos
  const edge = r * 1.3
  const clamp = (x: number, max: number): number => Math.min(Math.max(x, Math.min(edge, max / 2)), Math.max(max - edge, max / 2))
  return [clamp(ex / 2 + sx + mx, ex), clamp(ey / 2 + sy - my, ey)]
}

/**
 * Where the pirate goes: centred above the rose on screen, its cutlass just
 * over the rope, and the angle (radians, canvas clockwise) to draw it at in
 * the north-up image so that, once the host turns the image with the map, it
 * stands upright on screen.
 */
export function piratePosition(v: CompassView, rose: [number, number], r: number = COMPASS.radius): { x: number; y: number; angle: number } {
  const up = r * (1 - COMPASS.pirateOverlap) + pirateSize(r).h / 2
  // A screen offset of `up` straight up, turned into the image like any screen offset.
  return { x: rose[0] - up * Math.sin(v.rotation), y: rose[1] - up * Math.cos(v.rotation), angle: -v.rotation }
}
