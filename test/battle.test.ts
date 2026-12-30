// Ship battles: the rules, the map math, and which ships the server offers.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BATTLE, battleDelayMs, boxContains, lonLatToScreen, parseBox, pickPair, planBattle, type Box } from '../src/shared/battle'
import { cssToLonLat, lonLatToMerc, screenToImage, type Pt } from '../src/shared/sea-monster'
import { BEACON_MS, DISTRESS_MS, hasAlarm, MAX_AGE_FIGHTING_MS, MAX_AGE_MS, MAX_SHIPS, shipsIn } from '../src/ships'

/** A repeatable random source. */
function seeded(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) % 4294967296
    return s / 4294967296
  }
}

test('the wait between battles stays within its bounds', () => {
  assert.equal(battleDelayMs(() => 0), BATTLE.minDelayMs)
  assert.ok(battleDelayMs(() => 0.9999) <= BATTLE.maxDelayMs)
})

test('ships fire in turn: a miss is answered, a hit ends it, and both give up in the end', () => {
  const rand = seeded(7)
  let hits = 0, draws = 0
  for (let n = 0; n < 500; n++) {
    const { shots, durationMs } = planBattle(rand, 250)
    assert.ok(shots.length >= 1 && shots.length <= BATTLE.maxShots)
    shots.forEach((s, i) => {
      const last = i === shots.length - 1
      if (!last) assert.equal(s.hit, false, 'only the last shot can hit')
      if (i) {
        assert.notEqual(s.by, shots[i - 1].by, 'the other ship shoots back')
        assert.ok(s.at >= shots[i - 1].at + shots[i - 1].flightMs, 'after the ball has landed')
      }
      const off = Math.hypot(...s.miss)
      assert.ok(s.miss[0] >= -1e-9, 'a miss never falls short, behind the guns at close range')
      assert.ok(off >= BATTLE.missMinPx - 1e-9 && off <= BATTLE.missMaxPx + 1e-9, 'a miss lands clear of the symbol')
    })
    const end = shots[shots.length - 1]
    if (end.hit) hits++
    else {
      draws++
      assert.equal(shots.length, BATTLE.maxShots)
    }
    assert.equal(durationMs, end.at + end.flightMs + (end.hit ? BATTLE.burnMs : BATTLE.settleMs))
  }
  assert.ok(hits > 400 && draws > 0, `${hits} hits, ${draws} draws`)
})

const screen = { w: 1000, h: 700 }
const ship = (x: number, y: number, self = false, moving = true): { self: boolean; moving: boolean; at: Pt } => ({ self, moving, at: [x, y] })

test('a pair is on screen and within range, or there is no battle', () => {
  assert.equal(pickPair(Math.random, [], screen), null)
  assert.equal(pickPair(Math.random, [ship(500, 300)], screen), null)
  assert.equal(pickPair(Math.random, [ship(500, 300), ship(520, 300)], screen), null, 'too close')
  assert.equal(pickPair(Math.random, [ship(100, 300), ship(900, 300)], screen), null, 'too far')
  assert.equal(pickPair(Math.random, [ship(20, 300), ship(220, 300)], screen), null, 'one at the edge')
  assert.ok(pickPair(Math.random, [ship(300, 300), ship(500, 300)], screen))
})

test('your own boat gets its share of battles in a crowd', () => {
  const rand = seeded(3)
  const crowd = [ship(500, 350, true), ...Array.from({ length: 12 }, (_, i) => ship(300 + (i % 4) * 130, 150 + Math.floor(i / 4) * 130))]
  let own = 0
  for (let i = 0; i < 1000; i++) if (pickPair(rand, crowd, screen)!.some((s) => s.self)) own++
  assert.ok(own > 270 && own < 430, `${own} of 1000`)
})

test('ships under way are picked over a harbour full of boats, but not always', () => {
  const rand = seeded(5)
  const harbour = Array.from({ length: 30 }, (_, i) => ship(600 + (i % 6) * 60, 100 + Math.floor(i / 6) * 90, false, false))
  let atSea = 0
  for (let i = 0; i < 1000; i++) if (pickPair(rand, [...harbour, ship(150, 600), ship(350, 600)], screen)!.every((s) => s.moving)) atSea++
  assert.ok(atSea > 750 && atSea < 870, `${atSea} of 1000`)
  assert.ok(pickPair(rand, harbour, screen), 'boats lying still fight too')
})

test('ships under way are preferred over your own boat and one lying still', () => {
  const rand = seeded(9)
  const ships = [ship(100, 100, true), ship(200, 100, false, false), ship(800, 600), ship(900, 600)]
  let atSea = 0
  for (let i = 0; i < 1000; i++) if (pickPair(rand, ships, screen)!.every((s) => s.moving && !s.self)) atSea++
  assert.ok(atSea > 800, `${atSea} of 1000`)
})

test('a place on screen comes back from lon/lat, at any rotation and across the antimeridian', () => {
  for (const lon of [-81, 179.99])
    for (const rotation of [0, 0.7, Math.PI, -1.9]) {
      const c = lonLatToMerc([lon, 24.6])
      const res = 5
      const box = { extent: [c[0] - 5000, c[1] - 4000, c[0] + 5000, c[1] + 4000] as [number, number, number, number], resolution: res, pixelRatio: 1 }
      const center: Pt = [c[0] + 200, c[1] - 150]
      const [lonOut, lat] = cssToLonLat(box, screenToImage({ ...box, rotation }, screen, [620, 210], center))
      const back = lonLatToScreen(box, { center, rotation }, screen, [lonOut > 180 ? lonOut - 360 : lonOut, lat])
      assert.ok(Math.hypot(back[0] - 620, back[1] - 210) < 0.01, `${back}`)
    }
})

test('boxes: parsing, and across the antimeridian', () => {
  assert.deepEqual(parseBox('-81,24,-80,25'), [-81, 24, -80, 25])
  for (const bad of [undefined, '', '1,2,3', '1,2,3,', '1,2,3,x', '-181,0,1,1', '0,5,1,4', '0,-91,1,1']) assert.equal(parseBox(bad), null, String(bad))
  assert.ok(boxContains([170, -10, -170, 10], [175, 0]))
  assert.ok(boxContains([170, -10, -170, 10], [-175, 0]))
  assert.ok(!boxContains([170, -10, -170, 10], [0, 0]))
})

// --- The server's ships ---

const NOW = Date.parse('2026-06-01T12:00:00Z')
const BOX: Box = [-82, 24, -80, 25]
const SELF = 'urn:mrn:signalk:uuid:me'
const vessel = (o: { sog?: number; state?: string; type?: number; age?: number; lon?: number; notifications?: unknown } = {}): Record<string, unknown> => ({
  navigation: {
    position: { value: { longitude: o.lon ?? -81, latitude: 24.5 }, timestamp: new Date(NOW - (o.age ?? 5_000)).toISOString() },
    ...('sog' in o && o.sog === undefined ? {} : { speedOverGround: { value: o.sog ?? 4 } }),
    ...(o.state ? { state: { value: o.state } } : {})
  },
  ...(o.type ? { design: { aisShipType: { value: { id: o.type, name: 'x' } } } } : {}),
  ...(o.notifications ? { notifications: o.notifications } : {})
})
const ids = (vessels: Record<string, unknown>): string[] => shipsIn(vessels, `vessels.${SELF}`, BOX, NOW).ships.map((s) => s.id)
const mmsi = (n: number): string => `urn:mrn:imo:mmsi:${n}`

test('ships fight whatever their speed; moored, stale and far ones do not', () => {
  assert.deepEqual(
    ids({
      [mmsi(367000001)]: vessel(),
      [mmsi(367000002)]: vessel({ sog: 0 }),
      [mmsi(367000003)]: vessel({ sog: undefined }),
      [mmsi(367000004)]: vessel({ age: MAX_AGE_MS + 1 }),
      [mmsi(367000005)]: vessel({ lon: -70 }),
      [mmsi(367000006)]: vessel({ state: 'moored' }),
      [mmsi(367000007)]: vessel({ state: 'anchored' }),
      [mmsi(367000008)]: {}
    }),
    [mmsi(367000001), mmsi(367000002), mmsi(367000003)]
  )
})

test('a late position does not take a ship out of its battle, but trouble does', () => {
  const id = mmsi(367000001)
  const kept = (v: Record<string, unknown>): number => shipsIn({ [id]: v }, SELF, BOX, NOW, undefined, [id]).ships.length
  assert.equal(kept(vessel({ age: MAX_AGE_MS + 1 })), 1)
  assert.equal(kept(vessel({ age: MAX_AGE_FIGHTING_MS + 1 })), 0)
  assert.equal(kept(vessel({ state: 'not under command' })), 0)
})

test('nobody in trouble, or helping someone who is, takes part', () => {
  assert.deepEqual(
    ids({
      [mmsi(970123456)]: vessel(),
      [mmsi(972123456)]: vessel(),
      [mmsi(974123456)]: vessel(),
      [mmsi(111232500)]: vessel(),
      [mmsi(367000001)]: vessel({ state: 'not under command' }),
      [mmsi(367000002)]: vessel({ state: 'not-under-command' }),
      [mmsi(367000003)]: vessel({ state: 'aground' }),
      [mmsi(367000004)]: vessel({ state: 'ais-sart' }),
      [mmsi(367000005)]: vessel({ type: 51 }),
      [mmsi(367000006)]: vessel({ type: 58 })
    }),
    []
  )
})

test('your own boat takes part at rest, but not aground or as a rescue vessel', () => {
  const own = (state: string): unknown => shipsIn({ [SELF]: vessel({ sog: 0, state }) }, SELF, BOX, NOW).ships
  assert.deepEqual(own('anchored'), [{ id: SELF, pos: [-81, 24.5], self: true, moving: false }])
  assert.deepEqual(own('aground'), [])
  assert.deepEqual(shipsIn({ [SELF]: vessel({ type: 51 }) }, SELF, BOX, NOW).ships, [])
})

test('an active alarm on your own boat stops all battles', () => {
  const at = (state: string): unknown => ({ navigation: { anchor: { value: { state, message: 'x' } } } })
  assert.equal(hasAlarm(at('alarm'), NOW), true)
  assert.equal(hasAlarm(at('emergency'), NOW), true)
  assert.equal(hasAlarm(at('alert'), NOW), false)
  assert.equal(hasAlarm(undefined, NOW), false)
  const vessels = { [SELF]: vessel({ notifications: at('alarm') }), [mmsi(367000001)]: vessel() }
  assert.deepEqual(shipsIn(vessels, SELF, BOX, NOW), { quiet: true, ships: [] })
})

test('a crowd is cut to the ships nearest the middle', () => {
  const crowd = Object.fromEntries(Array.from({ length: MAX_SHIPS + 40 }, (_, i) => [mmsi(367000000 + i), vessel({ lon: -80.001 - i * 0.0099 })]))
  const { ships } = shipsIn(crowd, SELF, BOX, NOW)
  assert.equal(ships.length, MAX_SHIPS)
  assert.ok(ships.every((s) => Math.abs(s.pos[0] + 81) < 0.65))
})

const iso = (ageMs: number): string => new Date(NOW - ageMs).toISOString()

test('a DSC distress call, which has no state, stops all battles for an hour; the caller stays out after that', () => {
  const caller = (ageMs: number): Record<string, unknown> => ({
    [mmsi(367000001)]: vessel({ notifications: { sinking: { value: { message: 'DSC Distress Received! Nature of distress: sinking' }, timestamp: iso(ageMs) } } }),
    [mmsi(367000002)]: vessel()
  })
  assert.deepEqual(shipsIn(caller(60_000), SELF, BOX, NOW), { quiet: true, ships: [] })
  assert.deepEqual(ids(caller(DISTRESS_MS + 1)), [mmsi(367000002)])
  // Cleared by hand.
  assert.deepEqual(ids({ [mmsi(367000001)]: vessel({ notifications: { mob: { value: { state: 'normal' }, timestamp: iso(0) } } }) }), [mmsi(367000001)])
})

test('a distress beacon in the view stops all battles, under vessels or sar', () => {
  const beacon = { [mmsi(972123456)]: vessel() }
  const ship = { [mmsi(367000001)]: vessel() }
  assert.equal(shipsIn({ ...ship, ...beacon }, SELF, BOX, NOW).quiet, true)
  assert.equal(shipsIn(ship, SELF, BOX, NOW, beacon).quiet, true)
  assert.equal(shipsIn(ship, SELF, BOX, NOW, { [mmsi(972123456)]: vessel({ lon: -60 }) }).quiet, false, 'far away')
  assert.equal(shipsIn(ship, SELF, BOX, NOW, { [mmsi(972123456)]: vessel({ age: BEACON_MS + 1 }) }).quiet, false, 'long silent')
  assert.equal(shipsIn(ship, SELF, BOX, NOW, { [mmsi(111232500)]: vessel() }).quiet, false, 'a rescue aircraft is no beacon')
})

test('a recent alarm of one source is not hidden by another, but an old one cleared elsewhere is', () => {
  const two = (ageMs: number): unknown => ({
    depth: { value: { state: 'normal' }, timestamp: iso(0), values: { a: { value: { state: 'alarm' }, timestamp: iso(ageMs) }, b: { value: { state: 'normal' }, timestamp: iso(0) } } }
  })
  assert.equal(hasAlarm(two(60_000), NOW), true)
  assert.equal(hasAlarm(two(2 * 60 * 60_000), NOW), false)
  // The current value counts however old it is.
  assert.equal(hasAlarm({ depth: { value: { state: 'alarm' }, timestamp: iso(5 * 60 * 60_000) } }, NOW), true)
})

test('the limit never drops your own boat or the ships already fighting', () => {
  const crowd = Object.fromEntries(Array.from({ length: MAX_SHIPS + 40 }, (_, i) => [mmsi(367000000 + i), vessel()]))
  const far = mmsi(367999999)
  const { ships } = shipsIn({ ...crowd, [far]: vessel({ lon: -80.01 }), [SELF]: vessel({ lon: -81.99 }) }, SELF, BOX, NOW, undefined, [far])
  assert.equal(ships.length, MAX_SHIPS)
  assert.ok(ships.some((x) => x.self) && ships.some((x) => x.id === far))
})
