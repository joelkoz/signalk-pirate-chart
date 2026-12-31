// Which ships may take part in a ship battle (GET /api/ships): your own boat
// and the AIS targets inside a box that are not moored or anchored, read from the server's data
// model. The battles are make-believe on real ships, so anything in, or
// attending to, real trouble is left out, and an active alarm, a distress call
// or a distress beacon stops them all.
import { boxContains, type Box, type Ship, type ShipsAnswer } from './shared/battle'
import type { Pt } from './shared/sea-monster'

/** A position older than this is stale, ms: Freeboard-SK's own default, after which it draws a ghost ship. */
export const MAX_AGE_MS = 6 * 60_000
/** The same for a ship already fighting, ms, so a late report does not end its battle: Freeboard-SK then removes it. */
export const MAX_AGE_FIGHTING_MS = 9 * 60_000
/** The least speed of a ship under way, m/s. */
const MIN_WAY = 0.3
/** The most ships in one answer: the nearest to the middle of the box, and always your own boat. */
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

const mmsiOf = (id: string, v: unknown): string => (isTree(v) && v.mmsi !== undefined ? String(v.mmsi) : (/mmsi:(\d+)/.exec(id)?.[1] ?? ''))

function lonLat(p: unknown): Pt | undefined {
  if (!isTree(p)) return undefined
  const { longitude: lon, latitude: lat } = p
  return typeof lon === 'number' && typeof lat === 'number' && Number.isFinite(lon) && Number.isFinite(lat) ? [lon, lat] : undefined
}

function shipOf(id: string, v: unknown, self: boolean, now: number, maxAgeMs: number): Ship | undefined {
  const pos = at(v, 'navigation.position')
  const p = lonLat(pos?.value)
  if (!p || !isFresh(pos?.timestamp, now, maxAgeMs)) return undefined
  if (MMSI_OUT.test(mmsiOf(id, v))) return undefined
  const type = at(v, 'design.aisShipType')?.value
  if (isTree(type) && TYPES_OUT.has(Number(type.id))) return undefined
  const state = String(at(v, 'navigation.state')?.value ?? '').toLowerCase().replace(/[-_]/g, ' ')
  // Your own boat may fight at anchor.
  if (STATES_OUT.has(state) && !(self && (state === 'anchored' || state === 'moored'))) return undefined
  const sog = at(v, 'navigation.speedOverGround')?.value
  return { id, pos: p, self, moving: typeof sog === 'number' && sog >= MIN_WAY }
}

/** The natures of a DSC distress call, as the server's NMEA parsers name its notification. */
const DISTRESS = new Set([
  'fire', 'flooding', 'collision', 'grounding', 'listing', 'sinking', 'adrift',
  'undesignated', 'unassigned', 'abandon', 'piracy', 'mob', 'epirb'
])
/** How long a distress heard keeps the peace, ms: nothing on the server clears a DSC one. */
export const DISTRESS_MS = 60 * 60_000
/** How long one source's own notification counts beside the current one, ms. */
const SOURCE_MS = 60 * 60_000
/** How long a distress beacon last heard does, ms. */
export const BEACON_MS = 10 * 60_000

const isFresh = (timestamp: unknown, now: number, maxMs: number): boolean => now - Date.parse(String(timestamp)) <= maxMs

/**
 * Every notification in a tree: its name, value and time. Besides the current
 * value, each source's own is included while it is recent: one source must not
 * hide another's alarm, but an old one stays there for good when another source
 * clears it.
 */
function* notifications(node: unknown, now: number, name = ''): Generator<{ name: string; value: Tree; timestamp: unknown }> {
  if (!isTree(node)) return
  if (isTree(node.value)) yield { name, value: node.value, timestamp: node.timestamp }
  for (const [k, child] of Object.entries(node)) {
    if (k === 'values' && isTree(child)) {
      for (const v of Object.values(child)) {
        if (isTree(v) && isFresh(v.timestamp, now, SOURCE_MS)) yield* notifications(v, now, name)
      }
    } else if (k !== 'value') yield* notifications(child, now, k)
  }
}

const isAlarm = (value: Tree): boolean => value.state === 'alarm' || value.state === 'emergency'
/** A distress call: a DSC one carries a message but no state. */
const isDistress = (name: string, value: Tree): boolean => DISTRESS.has(name) && (value.state === undefined || isAlarm(value))

/** Whether any notification in the tree, from any source, is an alarm or an emergency. */
export function hasAlarm(node: unknown, now: number): boolean {
  for (const n of notifications(node, now)) if (isAlarm(n.value)) return true
  return false
}

/** An AIS-SART, man overboard or EPIRB beacon heard lately inside the box; newer servers keep them under `sar`. */
function hasBeacon(tree: unknown, box: Box, now: number): boolean {
  if (!isTree(tree)) return false
  return Object.entries(tree).some(([id, v]) => {
    if (!/^97[024]/.test(mmsiOf(id, v))) return false
    const pos = at(v, 'navigation.position')
    const p = lonLat(pos?.value)
    return p !== undefined && isFresh(pos?.timestamp, now, BEACON_MS) && boxContains(box, p)
  })
}

/**
 * The ships that may fight inside `box`, from the data model's `vessels` and
 * `sar` (by id). `keep`: the ids of ships already
 * fighting, which the ship limit does not drop and an older position will do for.
 */
export function shipsIn(vessels: unknown, selfId: string, box: Box, now: number, sar?: unknown, keep: readonly string[] = []): ShipsAnswer {
  const quiet: ShipsAnswer = { quiet: true, ships: [] }
  if (hasBeacon(sar, box, now) || hasBeacon(vessels, box, now)) return quiet
  if (!isTree(vessels)) return { quiet: false, ships: [] }
  const self = selfId.replace(/^vessels\./, '')
  if (hasAlarm(at(vessels[self], 'notifications'), now)) return quiet
  const ships: Ship[] = []
  for (const [id, v] of Object.entries(vessels)) {
    let troubled = false
    for (const n of notifications(at(v, 'notifications'), now)) {
      const distress = isDistress(n.name, n.value)
      // A distress call heard, wherever it came from: no games while it may be going on.
      if (distress && isFresh(n.timestamp, now, DISTRESS_MS)) return quiet
      // Later, or with any other alarm of its own, the ship itself still stays out.
      if (distress || isAlarm(n.value)) troubled = true
    }
    const s = troubled ? undefined : shipOf(id, v, id === self, now, keep.includes(id) ? MAX_AGE_FIGHTING_MS : MAX_AGE_MS)
    if (s && boxContains(box, s.pos)) ships.push(s)
  }
  if (ships.length > MAX_SHIPS) {
    const [w, so, e, n] = box
    const lon = w <= e ? (w + e) / 2 : (w + e + 360) / 2
    const k = Math.cos((((so + n) / 2) * Math.PI) / 180)
    const d = ({ id, self: own, pos }: Ship): number =>
      own || keep.includes(id) ? -1 : Math.hypot(((((pos[0] - lon) % 360) + 540) % 360 - 180) * k, pos[1] - (so + n) / 2)
    ships.sort((a, b) => d(a) - d(b))
    ships.length = MAX_SHIPS
  }
  return { quiet: false, ships }
}
