// The fantasy symbols this plugin serves (REQUIREMENTS §12; the list and art
// notes are in docs/fantasy-symbols-catalog.md). UUIDs are fixed forever, so
// references to a symbol stay valid across versions.

/** The configuration page shows one box per group, in this order. */
export const SYMBOL_GROUPS = [
  {
    id: 'fantasy',
    title: 'Fantasy route, waypoint and vessel symbols',
    description:
      'Route markers, your own boat, plain waypoints, current arrows and anchorages in pirate style, plus pirate symbols added to the waypoint and note icon pickers.'
  },
  {
    id: 'ais',
    title: 'AIS targets as pirate ships',
    description: 'Each AIS vessel type as a pirate ship (sloops, galleons, a kraken for "other"…). Moored targets stay dots.'
  }
] as const

export type SymbolGroup = (typeof SYMBOL_GROUPS)[number]['id']

export interface SymbolDef {
  /** Local id: the FSK built-in id for overrides, the picker id otherwise. */
  id: string
  uuid: string
  name: string
  description: string
  group: SymbolGroup
  /** Replaces FSK's built-in of the same id (alias fsk:<id>). */
  override: boolean
  /** Offered in FSK's pickers (alias custom:pirate-<id>). */
  picker: boolean
  roles: string[]
  /** Intrinsic SVG size in px (must match the file's width/height). */
  size: [number, number]
  scale: number
  /** Pixels from the SVG's top-left; also the rotation pivot. */
  anchor: [number, number]
  gpxSym?: string
  /**
   * Another art for the symbol named here, picked by Freeboard-SK (e.g. which way
   * the bow points). It shares that symbol's switch and scale and has no entry of
   * its own on the configuration page.
   */
  variantOf?: string
}

type Partial3 = Omit<SymbolDef, 'override' | 'picker' | 'group' | 'roles' | 'size' | 'scale' | 'anchor'>

// Base sizes: 1.5x the FSK built-in each replaces (route 0.65 -> 0.975, AIS
// 1 -> 1.5, ...), so the art reads on the chart. Symbols that read better
// larger or smaller pass their own scale, tuned by eye in FSK (2026-12-04).
const ROUTE = { size: [37, 37] as [number, number] }
const AIS = { size: [32, 32] as [number, number], scale: 1.5, anchor: [16, 16] as [number, number] }
const PICKER = { size: [37, 37] as [number, number], scale: 0.975 }
const BOTTOM: [number, number] = [18.5, 36]
const MIDDLE: [number, number] = [18.5, 18.5]

const override = (s: Partial3, group: SymbolGroup, roles: string[], size: [number, number], scale: number, anchor: [number, number]): SymbolDef =>
  ({ ...s, group, override: true, picker: false, roles, size, scale, anchor })
const ais = (id: string, uuid: string, name: string, description: string): SymbolDef =>
  override({ id, uuid, name, description }, 'ais', ['map-marker'], AIS.size, AIS.scale, AIS.anchor)
const picker = (s: Partial3, roles: string[], anchor: [number, number], gpxSym?: string, scale = PICKER.scale): SymbolDef =>
  ({ ...s, group: 'fantasy', override: false, picker: true, roles, size: PICKER.size, scale, anchor, ...(gpxSym ? { gpxSym } : {}) })

export const SYMBOLS: readonly SymbolDef[] = [
  // Route markers, own vessel, waypoint and anchorage (the "fantasy" group).
  override({ id: 'route-start', uuid: '4b9cd47a-39a2-4149-8f77-496e06db7ba3', name: 'Blue Peter (route start)', description: 'The Blue Peter, flown when about to sail, marks the start of a route.' },
    'fantasy', ['map-marker'], ROUTE.size, 0.781, [7, 37]),
  override({ id: 'route-waypoint', uuid: '9a52c44e-29c5-40bd-b240-e7d4171a2f17', name: 'Pointing hand (route point)', description: 'An old-map pointing hand along each leg of a route.' },
    // Anchored at the wrist, just ahead of the cuff, so the hand rides the leg.
    'fantasy', ['map-marker'], ROUTE.size, 0.75, [21.5, 28.5]),
  override({ id: 'route-end', uuid: '388b6f84-4e57-4c82-95e8-ccbc50bcd173', name: 'X marks the spot (route end)', description: 'A big red X marks the end of a route.' },
    'fantasy', ['map-marker'], ROUTE.size, 1.628, MIDDLE),
  override({ id: 'vessel-self', uuid: 'f58aa907-4dfb-4de8-8e14-d1f4d3c4d575', name: "Captain's ship", description: 'Your own vessel as the flagship.' },
    // The hull runs down the left edge with the sails spread to starboard, so
    // the anchor (position and rotation pivot) sits mid-hull, not mid-image.
    // FSK ignores scale here (it uses the user's vessel icon scale), so the
    // size is in the SVG itself: 54x78 over a 64x92 viewBox (the
    // three-masted rig), with the anchor scaled to match.
    'fantasy', ['map-marker'], [54, 78], 0.9, [8.44, 41.53]),
  // The same ship mirrored, hull on the right, for when the bow points into the
  // right half of the screen (Freeboard-SK's vessel-self-right; vessel-self covers
  // the left half). Drawn with vessel-self's switch and scale.
  { ...override({ id: 'vessel-self-right', uuid: '62b197d5-c01d-45f6-a007-20d022a2631c', name: "Captain's ship (heading right)", description: 'Your own vessel as the flagship, mirrored for headings to the right of the screen.' },
    'fantasy', ['map-marker'], [54, 78], 0.9, [45.56, 41.53]), variantOf: 'vessel-self' },
  override({ id: 'waypoint', uuid: 'd875be9f-a606-4658-8458-d233aec74f87', name: 'Dagger (waypoint)', description: 'A dagger stuck in the map marks a waypoint.' },
    'fantasy', ['waypoint'], [24, 24], 1.847, [12, 24]),
  override({ id: 'anchorage', uuid: '32a489b7-b6d3-48bd-bd9d-401bfa3ca1b9', name: "Fisherman's anchor (anchorage)", description: "An old fisherman's anchor marks an anchorage." },
    'fantasy', ['note', 'waypoint'], ROUTE.size, 0.68, BOTTOM),

  // AIS targets as pirate ships (the "ais" group).
  ais('ais_active', 'a26c3dd9-52ae-4d2d-9ffe-44033b7ba14a', 'Pirate sloop', 'Pleasure and sailing craft, and unknown types.'),
  ais('ais_passenger', 'defb0f0d-afc9-4dad-8fba-78dc56d6d381', 'Treasure galleon', 'Passenger vessels.'),
  ais('ais_cargo', '19b79a8d-4d8b-423e-9406-29f7476245db', 'Merchant fluyt', 'Cargo vessels.'),
  ais('ais_tanker', '4d1f8d53-62b8-42c8-b37f-489768a5d6ec', 'Rum barge', 'Tankers.'),
  ais('ais_fishing', '55b76123-ea05-4690-9e60-8e6d1e0f3bc9', 'Whaler', 'Fishing vessels.'),
  ais('ais_special', '5573ffa8-c3eb-44a1-b859-b5e29cff0f22', "Navy man-o'-war", 'Tugs, pilots, search and rescue, law enforcement, military.'),
  ais('ais_highspeed', 'da33d062-a50c-4eab-bfb8-5ec07a622934', 'Oared galley', 'High-speed craft.'),
  ais('ais_other', '903f7449-3232-42b3-b76f-1fd743257a95', 'Kraken', 'Other vessel types.'),
  ais('ais_inactive', '137e3161-4fad-45ca-bbcc-53b0073deed6', 'Ghost ship', 'A target with no recent position report.'),
  ais('ais_buddy', '95e32113-cb41-4583-851a-39922e31504c', 'Allied pirate ship', 'A vessel marked as a buddy.'),
  ais('ais_self', 'a1ba9f98-64b4-45db-95a9-6fde55247634', 'Ship in the spyglass', 'The selected AIS target.'),

  // Picker symbols (custom:pirate-<id>), in the "fantasy" group.
  picker({ id: 'treasure-chest', uuid: '4f5a50f3-3f27-437f-9315-897ea04bd9a2', name: 'Treasure chest', description: 'An open chest spilling gold.' }, ['note', 'waypoint'], BOTTOM, undefined, 1.562),
  picker({ id: 'x-marks-the-spot', uuid: 'b888f402-1dbf-4abe-b757-15dae3832d7e', name: 'X marks the spot', description: 'A small red X.' }, ['note', 'waypoint'], MIDDLE, undefined, 1.089),
  picker({ id: 'skull-crossbones', uuid: 'ff4d46e7-438e-45bf-82a3-bf9db69b344f', name: 'Skull and crossbones', description: 'Danger, or pirates.' }, ['note', 'waypoint'], MIDDLE, 'Skull and Crossbones'),
  picker({ id: 'sea-serpent', uuid: '7ceac949-2648-4ea0-9b7f-4580f8a7a492', name: 'Sea serpent', description: 'Here be serpents.' }, ['note', 'waypoint'], [18.5, 30], undefined, 1.953),
  picker({ id: 'sea-serpent2', uuid: 'b67dba95-b973-47ca-8d7e-37e6118ef6b7', name: 'Coiled sea serpent', description: 'A horned serpent rising through a line of breaking surf.' }, ['waypoint'], MIDDLE, undefined, 1.953),
  picker({ id: 'kraken', uuid: '33a2f0d5-74bf-4dc8-bd0c-19dddc69354b', name: 'Kraken', description: 'Tentacles rising from the deep.' }, ['note', 'waypoint'], [18.5, 31], undefined, 1.9),
  picker({ id: 'jolly-roger', uuid: 'd024d622-fa01-48ab-bf5b-22e08b9fcc1b', name: 'Jolly Roger', description: 'A pirate flag.' }, ['note', 'waypoint'], [10, 36]),
  picker({ id: 'shipwreck', uuid: '1bf0630f-067b-45b8-83dd-8dc49cdfc156', name: 'Shipwreck', description: 'A broken hull with its mast askew.' }, ['note', 'waypoint'], [18.5, 33], 'Shipwreck', 1.606),
  picker({ id: 'treasure-island', uuid: 'd48560a1-98d6-4199-a0c4-69c57061810d', name: 'Treasure island', description: 'A palm on a sandy island.' }, ['note', 'waypoint'], [18.5, 34]),
  picker({ id: 'message-bottle', uuid: '682d46ad-c11b-4ca5-86be-73908bcdf6a0', name: 'Message in a bottle', description: 'A corked message bottle floating in ripples.' }, ['note', 'waypoint'], MIDDLE, undefined, 1.2),
  picker({ id: 'whirlpool', uuid: '0aa9b3c5-7564-411a-a786-961b478d187d', name: 'Whirlpool', description: 'A swirling whirlpool.' }, ['note', 'waypoint'], MIDDLE),
  picker({ id: 'mermaid', uuid: 'a1e45fd2-2fd1-4267-8ba8-cbb8f75bf730', name: 'Mermaid', description: 'A mermaid on a rock.' }, ['note'], BOTTOM, undefined, 1.698),
  picker({ id: 'cannon', uuid: '92cb6b97-3ef4-4f8c-bb82-2af7bc08eeee', name: 'Cannon', description: 'A cannon on its carriage.' }, ['note'], [18.5, 35]),
  picker({ id: 'doubloons', uuid: '020d9d36-1727-4bc8-8ca1-16e703950774', name: 'Doubloons', description: 'A stack of gold coins.' }, ['note', 'waypoint'], [18.5, 35]),
  picker({ id: 'here-be-dragons', uuid: 'd448fe80-82a0-4fbf-a9f5-6396f01436d8', name: 'Here be dragons', description: 'A dragon over a scroll.' }, ['note'], MIDDLE),

  // Current arrows for the tidal and ocean overlays (the "fantasy" group).
  override({ id: 'tidalCurrentIndicator-arrow', uuid: '92e9c418-eb8e-441e-9567-b40a0721715a', name: 'Tidal current arrow', description: 'A tapered pen stroke showing the direction of the tidal current.' },
    'fantasy', ['map-marker'], [24, 24], 1, [12, 12]),
  override({ id: 'oceanCurrentIndicator-arrow', uuid: 'b7322ad0-3c53-4604-95cb-67fee411c53e', name: 'Ocean current arrow', description: 'A tapered pen stroke showing the direction of the ocean current.' },
    'fantasy', ['map-marker'], [24, 34], 1, [12, 18.7]),

  // Additional waypoint symbols, appended in the order introduced.
  picker({ id: 'sea-turtle', uuid: '28164b4d-964a-4afb-adf5-2ac62766eb35', name: 'Sea turtle', description: 'A swimming turtle leaving a rippled wake.' }, ['waypoint'], MIDDLE, undefined, 1.562),
  picker({ id: 'pirate-barrel', uuid: 'a8918de1-c9fe-4bb2-80bc-2eac086dc7f5', name: 'Pirate on a barrel', description: 'A castaway in a tricorn clinging to a floating barrel.' }, ['waypoint'], MIDDLE, undefined, 1.562)
]

/** The ids that have their own setting (and configuration page entry): every symbol but a variant. */
export const SETTING_IDS: readonly string[] = SYMBOLS.filter((d) => !d.variantOf).map((d) => d.id)

/** The id whose setting a symbol follows: its own, or the symbol it is a variant of. */
export const settingIdOf = (def: SymbolDef): string => def.variantOf ?? def.id

/** Every alias of a symbol: its own, plus fsk:/custom: where it applies. */
export function aliasesOf(def: SymbolDef): string[] {
  const out = [`pirate:${def.id}`]
  if (def.override) out.push(`fsk:${def.id}`)
  if (def.picker) out.push(`custom:pirate-${def.id}`)
  return out
}
