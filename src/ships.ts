// Which ships may take part in a ship battle (GET /api/ships): your own boat
// and the AIS targets under way inside a box, read from the server's data
// model. The battles are make-believe on real ships, so anything in, or
// attending to, real trouble is left out, and an active alarm stops them all.
import { boxContains, type Box, type Ship, type ShipsAnswer } from './shared/battle'

/** A position older than this is not where the ship is, ms. */
export const MAX_AGE_MS = 3 * 60_000
/** An AIS target slower than this (m/s) lies still: Freeboard-SK draws many of those as dots. */
export const MIN_SPEED = 0.3
/** The most ships in one answer: the nearest to the middle of the box. */
export const MAX_SHIPS = 60

// Compared in lower case with - and _ read as spaces.
const STATES_OUT = new Set(['aground', 'not under command', 'ais sart', 'anchored', 'moored'])
/** AIS ship types left out: search and rescue (51) and medical transport (58). */
const TYPES_OUT = new Set([51, 58])
/** AIS-SART, man overboard and EPIRB beacons, and search and rescue aircraft. */
const MMSI_OUT = /^(970|972|974|111)/

type Tree = Record<string, unknown>
const isTree = (o: unknown): o is Tree => typeof o === 'object' && o !== null && !Array.isArray(o)

/** The node at a dotted path of the full data model. */
function at(o: unknown, path: string): Tree | undefined {
  for (const k of path.split('.')) {
    if (!isTree(o)) return undefined
    o = o[k]
  }
  return isTree(o) ? o : undefined
}

function shipOf(id: string, v: unknown, self: boolean, now: number): Ship | undefined {
  const pos = at(v, 'navigation.position')
  const p = pos?.value
  if (!pos || !isTree(p)) return undefined
  const { longitude: lon, latitude: lat } = p
  if (typeof lon !== 'number' || typeof lat !== 'number' || !Number.isFinite(lon) || !Number.isFinite(lat)) return undefined
  const age = now - Date.parse(String(pos.timestamp))
  if (!(age <= MAX_AGE_MS)) return undefined
  if (!self) {
    const mmsi = isTree(v) && v.mmsi !== undefined ? String(v.mmsi) : (/mmsi:(\d+)/.exec(id)?.[1] ?? '')
    if (MMSI_OUT.test(mmsi)) return undefined
    const type = at(v, 'design.aisShipType')?.value
    if (isTree(type) && TYPES_OUT.has(Number(type.id))) return undefined
    const sog = at(v, 'navigation.speedOverGround')?.value
    if (typeof sog !== 'number' || sog < MIN_SPEED) return undefined
  }
  const state = String(at(v, 'navigation.state')?.value ?? '').toLowerCase().replace(/[-_]/g, ' ')
  // Your own boat may fight at anchor.
  if (STATES_OUT.has(state) && !(self && (state === 'anchored' || state === 'moored'))) return undefined
  return { id, pos: [lon, lat], self }
}

/** Whether any notification in the tree is an alarm or an emergency. */
export function hasAlarm(node: unknown): boolean {
  if (!isTree(node)) return false
  if (isTree(node.value) && (node.value.state === 'alarm' || node.value.state === 'emergency')) return true
  return Object.entries(node).some(([k, child]) => k !== 'value' && k !== 'values' && hasAlarm(child))
}

/** The ships of `vessels` (the data model's, by id) that may fight inside `box`. */
export function shipsIn(vessels: unknown, selfId: string, box: Box, now: number): ShipsAnswer {
  if (!isTree(vessels)) return { quiet: false, ships: [] }
  const self = selfId.replace(/^vessels\./, '')
  if (hasAlarm(at(vessels[self], 'notifications'))) return { quiet: true, ships: [] }
  const ships: Ship[] = []
  for (const [id, v] of Object.entries(vessels)) {
    const s = shipOf(id, v, id === self, now)
    if (s && boxContains(box, s.pos)) ships.push(s)
  }
  if (ships.length > MAX_SHIPS) {
    const [w, so, e, n] = box
    const lon = w <= e ? (w + e) / 2 : (w + e + 360) / 2
    const k = Math.cos((((so + n) / 2) * Math.PI) / 180)
    const d = ({ pos }: Ship): number => Math.hypot(((((pos[0] - lon) % 360) + 540) % 360 - 180) * k, pos[1] - (so + n) / 2)
    ships.sort((a, b) => d(a) - d(b))
    ships.length = MAX_SHIPS
  }
  return { quiet: false, ships }
}
