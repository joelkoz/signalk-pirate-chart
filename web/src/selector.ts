// World map with the snapZoom grid drawn: the chart's area is the set of grid
// squares (blocks) the user picks, any shape. Clicking a square toggles it;
// "Select area" adds every square a dragged rectangle touches. The budget and
// coverage come from shared/grid.ts, the same code the server checks with.
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import {
  MAX_SOURCE_TILES,
  MAX_ZOOM,
  MIN_ZOOM,
  blocksAtZoom,
  blocksInRect,
  normalizeBlocks,
  planFromBlocks,
  snapZoomFor,
  tileXToLon,
  tileYToLat,
  lonToTileX,
  latToTileY,
  type Block,
  type ChartPlan,
  type LonLatRect
} from '../../src/shared/grid'
import { vesselPosition } from './api'

const DEFAULT_MIN = 9
const DEFAULT_MAX = 13
/** A new chart's map opens on the boat at this zoom, close enough to click squares. */
const VESSEL_ZOOM = 10
const MAX_GRID_LINES = 160
/** Squares smaller than this on screen are too small to click. */
const MIN_BLOCK_PX = 8
const TILE_PX = 256
/** The browser clicks at the end of a Select area drag; that click must not toggle a square. */
const CLICK_AFTER_DRAW_MS = 400

export interface SelectorResult {
  name: string
  plan: ChartPlan
}

/** An existing chart to edit: the selector opens on it, filled in. */
export interface SelectorStart {
  name: string
  minzoom: number
  maxzoom: number
  blocks: Block[]
  bounds: [number, number, number, number]
}

export function openSelector(
  host: HTMLElement,
  onSubmit: (r: SelectorResult) => Promise<void>,
  onClose: () => void,
  editing?: SelectorStart
): void {
  host.innerHTML = `
    <section class="selector">
      <div class="toolbar">
        <label>Name <input id="sel-name" maxlength="60" placeholder="e.g. Florida Keys" /></label>
        <label>From zoom <select id="sel-min"></select></label>
        <label>to <select id="sel-max"></select></label>
        <button id="sel-draw" class="toggle" aria-pressed="false">Select area</button>
        <button id="sel-clear">Clear all</button>
      </div>
      <div id="sel-map"></div>
      <p id="sel-hint" class="hint"></p>
      <div id="sel-budget" class="budget" hidden>
        <div class="bar"><div id="sel-bar"></div></div>
        <p id="sel-budget-text"></p>
      </div>
      <p class="hint" id="sel-cover"></p>
      <div class="actions">
        <button id="sel-cancel">Cancel</button>
        <button id="sel-create" class="primary" disabled>${editing ? 'Save changes' : 'Create chart'}</button>
      </div>
      <p id="sel-error" class="error" hidden></p>
    </section>`

  const $ = <T extends HTMLElement>(id: string) => host.querySelector<T>('#' + id)!
  const minSel = $<HTMLSelectElement>('sel-min')
  const maxSel = $<HTMLSelectElement>('sel-max')
  const [firstMin, firstMax] = editing ? [editing.minzoom, editing.maxzoom] : [DEFAULT_MIN, DEFAULT_MAX]
  for (let z = MIN_ZOOM; z <= MAX_ZOOM; z++) {
    minSel.add(new Option(String(z), String(z), z === firstMin, z === firstMin))
    maxSel.add(new Option(String(z), String(z), z === firstMax, z === firstMax))
  }
  if (editing) $<HTMLInputElement>('sel-name').value = editing.name

  const map = L.map($('sel-map'), { minZoom: 2, maxBounds: [[-85, -180], [85, 180]], maxBoundsViscosity: 1, worldCopyJump: false }).setView([25, -80], 4)
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    noWrap: true,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map)

  const renderer = L.canvas()
  const grid = L.layerGroup().addTo(map)
  const squares = L.layerGroup().addTo(map)
  let dragLayer: L.Rectangle | undefined
  let plan: ChartPlan | undefined

  const zooms = (): [number, number] => {
    let min = Number(minSel.value)
    let max = Number(maxSel.value)
    if (min > max) [min, max] = [max, min]
    return [min, max]
  }

  // The selection, at the current snapZoom; it moves to the new grid when the zoom range changes.
  let sz = snapZoomFor(...zooms())
  const selected = new Map<string, Block>()
  const keyOf = (x: number, y: number): string => `${x},${y}`
  const setBlocks = (blocks: Block[]): void => {
    selected.clear()
    for (const b of blocks) selected.set(keyOf(...b), b)
  }
  // A chart saved before areas were blocks has none: it opens empty, zoomed to its old area.
  if (editing) setBlocks(editing.blocks ?? [])

  const blockPx = (): number => TILE_PX * 2 ** (map.getZoom() - sz)

  let drawing = false
  let drawEndedAt = 0
  const hint = (text?: string): void => {
    $('sel-hint').textContent =
      text ??
      (drawing
        ? 'Drag a rectangle: every square it touches is added. Press Select area again to cancel.'
        : selected.size
          ? 'The red squares are your chart. Click a square to add or remove it, or press Select area to add a rectangle of them.'
          : 'Pan and zoom to your cruising ground. Click grid squares to add them, or press Select area and drag a rectangle to add many at once.')
  }

  const drawGrid = (): void => {
    grid.clearLayers()
    hint()
    const b = map.getBounds()
    const west = Math.max(-180, b.getWest()), east = Math.min(180, b.getEast())
    const north = Math.min(85, b.getNorth()), south = Math.max(-85, b.getSouth())
    const x0 = Math.floor(lonToTileX(west, sz)), x1 = Math.ceil(lonToTileX(east, sz))
    const y0 = Math.floor(latToTileY(north, sz)), y1 = Math.ceil(latToTileY(south, sz))
    if (x1 - x0 + y1 - y0 > MAX_GRID_LINES || blockPx() < MIN_BLOCK_PX) {
      if (!drawing) hint(`Zoom the map in to see the grid squares (zoom ${sz} tiles).`)
      return
    }
    const style = { color: '#7a4f22', weight: 1, opacity: 0.45, interactive: false, renderer }
    for (let x = x0; x <= x1; x++) L.polyline([[tileYToLat(y0, sz), tileXToLon(x, sz)], [tileYToLat(y1, sz), tileXToLon(x, sz)]], style).addTo(grid)
    for (let y = y0; y <= y1; y++) L.polyline([[tileYToLat(y, sz), tileXToLon(x0, sz)], [tileYToLat(y, sz), tileXToLon(x1, sz)]], style).addTo(grid)
  }

  const drawSquares = (): void => {
    squares.clearLayers()
    const style = { color: '#a11d12', weight: 1, fillOpacity: 0.22, interactive: false, renderer }
    for (const [x, y] of selected.values())
      L.rectangle([[tileYToLat(y + 1, sz), tileXToLon(x, sz)], [tileYToLat(y, sz), tileXToLon(x + 1, sz)]], style).addTo(squares)
  }

  const refresh = (): void => {
    drawGrid()
    drawSquares()
    const name = $<HTMLInputElement>('sel-name').value.trim()
    const create = $<HTMLButtonElement>('sel-create')
    if (!selected.size) {
      plan = undefined
      $('sel-budget').hidden = true
      $('sel-cover').textContent = ''
      create.disabled = true
      return
    }
    const [min, max] = zooms()
    plan = planFromBlocks([...selected.values()], min, max)
    const pct = Math.min(100, (plan.sourceTotal / MAX_SOURCE_TILES) * 100)
    $('sel-budget').hidden = false
    $('sel-bar').style.width = `${pct}%`
    $('sel-bar').className = plan.withinBudget ? '' : 'over'
    $('sel-budget-text').textContent = plan.withinBudget
      ? `${plan.sourceTotal.toLocaleString()} of ${MAX_SOURCE_TILES.toLocaleString()} source tiles · ${plan.renderTotal.toLocaleString()} tiles to draw`
      : `${plan.sourceTotal.toLocaleString()} source tiles: over the ${MAX_SOURCE_TILES.toLocaleString()} limit. Lower the top zoom, remove some squares, or split the area into several charts.`
    $('sel-cover').textContent =
      plan.snapZoom > plan.minzoom
        ? `Zooms ${plan.snapZoom}–${plan.maxzoom} cover exactly the red squares; zooms ${plan.minzoom}–${plan.snapZoom - 1} also show some of their surroundings.`
        : `Every zoom covers exactly the red squares.`
    create.disabled = !plan.withinBudget || !name
  }

  const onZoomRange = (): void => {
    const next = snapZoomFor(...zooms())
    if (next !== sz) {
      setBlocks(blocksAtZoom([...selected.values()], sz, next))
      sz = next
    }
    refresh()
  }

  // Click (not drag) toggles one square.
  map.on('click', (ev: L.LeafletMouseEvent) => {
    if (drawing || Date.now() - drawEndedAt < CLICK_AFTER_DRAW_MS || blockPx() < MIN_BLOCK_PX) return
    const x = Math.floor(lonToTileX(ev.latlng.lng, sz))
    const y = Math.floor(latToTileY(ev.latlng.lat, sz))
    if (x < 0 || y < 0 || x >= 2 ** sz || y >= 2 ** sz) return
    const k = keyOf(x, y)
    if (selected.has(k)) selected.delete(k)
    else selected.set(k, [x, y])
    refresh()
  })

  // "Select area": one rectangle, dragged with pointer events (mouse and touch), adds its squares.
  let start: L.LatLng | undefined
  const mapEl = $('sel-map')
  const toLatLng = (ev: PointerEvent): L.LatLng => map.mouseEventToLatLng(ev as unknown as MouseEvent)
  const drawBtn = $<HTMLButtonElement>('sel-draw')
  const endDrawing = (): void => {
    drawing = false
    drawEndedAt = Date.now()
    drawBtn.classList.remove('active')
    drawBtn.setAttribute('aria-pressed', 'false')
    start = undefined
    map.dragging.enable()
    mapEl.classList.remove('drawing')
    dragLayer?.remove()
    dragLayer = undefined
  }
  // Pressed while active; pressing it again cancels.
  drawBtn.addEventListener('click', () => {
    if (drawing) {
      endDrawing()
      return hint()
    }
    drawing = true
    drawBtn.classList.add('active')
    drawBtn.setAttribute('aria-pressed', 'true')
    map.dragging.disable()
    mapEl.classList.add('drawing')
    hint()
  })
  mapEl.addEventListener('pointerdown', (ev) => {
    if (!drawing) return
    start = toLatLng(ev)
    mapEl.setPointerCapture(ev.pointerId)
  })
  mapEl.addEventListener('pointermove', (ev) => {
    if (!drawing || !start) return
    const b = L.latLngBounds(start, toLatLng(ev))
    if (dragLayer) dragLayer.setBounds(b)
    else dragLayer = L.rectangle(b, { color: '#3a2412', weight: 1, dashArray: '4 4', fill: false, interactive: false }).addTo(map)
  })
  mapEl.addEventListener('pointerup', (ev) => {
    if (!drawing || !start) return
    const end = toLatLng(ev)
    const clampLon = (v: number) => Math.max(-180, Math.min(180, v))
    const r: LonLatRect = {
      west: clampLon(Math.min(start.lng, end.lng)),
      east: clampLon(Math.max(start.lng, end.lng)),
      south: Math.min(start.lat, end.lat),
      north: Math.max(start.lat, end.lat)
    }
    endDrawing()
    if (r.east - r.west < 1e-6 || r.north - r.south < 1e-6) return hint()
    setBlocks(normalizeBlocks([...selected.values(), ...blocksInRect(r, sz)]))
    refresh()
  })

  $('sel-clear').addEventListener('click', () => {
    selected.clear()
    refresh()
  })
  map.on('moveend zoomend', drawGrid)
  minSel.addEventListener('change', onZoomRange)
  maxSel.addEventListener('change', onZoomRange)
  $('sel-name').addEventListener('input', refresh)
  $('sel-cancel').addEventListener('click', () => {
    map.remove()
    onClose()
  })
  $('sel-create').addEventListener('click', async () => {
    if (!plan) return
    const btn = $<HTMLButtonElement>('sel-create')
    btn.disabled = true
    $('sel-error').hidden = true
    try {
      await onSubmit({ name: $<HTMLInputElement>('sel-name').value.trim(), plan })
      map.remove()
      onClose()
    } catch (e) {
      $('sel-error').textContent = (e as Error).message
      $('sel-error').hidden = false
      btn.disabled = false
    }
  })

  if (editing) {
    const [w, s, e, n] = editing.bounds
    map.fitBounds([[s, w], [n, e]], { padding: [30, 30] })
  } else {
    // The position arrives later: leave the map alone if the user got there first.
    let touched = false
    const touch = (): void => void (touched = true)
    map.once('movestart zoomstart click unload', touch)
    drawBtn.addEventListener('click', touch, { once: true })
    void vesselPosition().then((p) => {
      if (p && !touched) map.setView([p.latitude, p.longitude], VESSEL_ZOOM)
    })
  }
  refresh()
}
