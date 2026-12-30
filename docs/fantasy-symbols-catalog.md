# Fantasy chart symbols: catalog

The list of Freeboard-SK (FSK) markers that the "Use fantasy chart symbols"
option of `signalk-pirate-chart` can replace, how FSK draws each one, a pirate-map
design for each, and the extra `custom:` symbols the plugin can offer in FSK's
pickers. REQUIREMENTS.md §12 holds the provider mechanics. This file decides
**which symbols ship**.

Status: **decided (Joel, 2026-12-04).** The agreed list is in
[§11 Agreed list](#11-agreed-list). Everything above it is the menu it was
chosen from.

Verified against FSK `master` at `a08e2227` (2026-12-04), from the source
first and the docs second.

---

## 1. How FSK applies an override (facts that shape the art)

Each fact below cites the FSK source it comes from.

1. **Alias.** A symbol replaces built-in `<id>` only through an
   **`fsk:<id>`** alias. FSK registers the bare id for the `fsk` namespace and
   for no other (`icons/symbols.service.ts`, `indexSymbol`). Every other alias,
   such as `pirate:<id>`, still renders when something names it exactly.
2. **First wins.** If two providers both claim `fsk:<id>`, the first one FSK
   registers wins (`overrides` keeps the first entry).
3. **Load time.** FSK fetches `/resources/symbols` at startup and again after a
   login. A change to the provider needs an FSK reload.
4. **SVG only, from a relative URL.** `isRenderableSymbol` rejects any
   `mediaType` other than `image/svg+xml`, any `data:` URL, and any absolute
   (`http://…`) or protocol-relative URL. The `url` must be a server path such
   as `/signalk/pirate-chart/symbols/x.svg`.
5. **Always give an `anchor`.** FSK builds every override with
   `anchorXUnits/anchorYUnits: 'pixels'` (`map-image-registry.service.ts`,
   `buildIcon`). Without an anchor, OpenLayers' default `[0.5, 0.5]` is read as
   *half a pixel*, which pins the marker by its top-left corner.
6. **Rotation turns about the anchor.** For anything FSK rotates (own vessel,
   AIS, route-waypoint, arrows), put the anchor at the pivot you want, which is
   usually the middle of the hull. Draw the bow at 12 o'clock: a plan view (from directly above) or a three-quarter view (from above and astern, hull and sails in perspective) both rotate correctly. A side profile (bow at 3 or 9 o'clock) does not: rotated, it points the wrong way and turns upside down heading south. This matches REQUIREMENTS.md §12.2.
7. **`scale` is honoured, except in three places:**
   - **`vessel-self`**: FSK replaces the symbol's scale with the user's
     *Settings → Vessels → icon scale* (default **0.9**). With *actual size* on,
     it also stretches the icon on each axis separately to the vessel's LOA and
     beam (`layer-vessel.component.ts`, `selfVesselIcon` / `actualSizeIconScale`).
   - **Ocean-current arrow**: FSK sets the scale from 0.65 to 1.15 by speed.
   - **Tidal-current arrow**: FSK sets the scale to `pixelSize / 24`
     (16–40 px), so it assumes a **24 px** canvas.
8. **Where an override shows.** Note and waypoint icons show the override on
   the map *and* in lists and pickers (through `resolveDisplayIcon`). AIS
   overrides show **on the map only**: the AIS list and dialogs use
   `getAisIcon()`, which never consults the symbol registry.
9. **Global.** An override applies to every chart and every user of the server,
   including when a real nautical chart is on screen. FSK has no way to tie a
   symbol set to a chart (see [§10](#10-needs-an-fsk-change)).
10. **Every SVG declares `width` and `height`.** Some browsers load an SVG
    without them as 0×0. There is no size limit: the displayed size is the
    SVG's own width and height × `scale` (`buildIcon`), and the tap target
    follows it.
11. **Labels sit at fixed offsets, whatever the symbol's size.** A waypoint's
    name is drawn 28 px above its anchor (`layer-waypoints.component.ts`), a
    note's 12 px above (`layer-notes.component.ts`), and an AIS target's 22 px
    below. Art taller than the built-in gets its label drawn across it.

## 2. Doc and code mismatches found

These are in `freeboard-sk/docs/freeboard/freeboard-symbol-support.md` against
the code. None of them blocks this plugin, but they belong in an FSK docs fix.

| # | Doc says | Code does |
|---|---|---|
| M1 | AIS list omits `ais_fishing` | `ais_fishing` exists and is overridable (`vessels.ts`, `AIS_TYPE_IDS.fishing`, AIS type 30). |
| M2 | POI list includes `diver-down` | There is no `diver-down` built-in (`poi.ts`). An `fsk:diver-down` symbol registers, but nothing draws it unless a note's `skIcon` is literally `diver-down`, and no picker offers it. |
| M3 | Weather stations: only `real-/virtual-weatherStation` | The wind barbs `real-weatherStation-5` … `-75` and `virtual-weatherStation-5` … `-75` (every 5 kn, 30 ids) are overridable too (`atons.ts` comment, `getMeteoIcon`). The **`real-`** barbs also draw the weather-forecast wind overlay (`layer-wind-weather.component.ts`). |
| M4 | "Create a custom symbol with the matching id" | It must be an **`fsk:`** alias (fact 1). `symbols-api.md` says this correctly. |
| M5 | `vessel-self` is "upright when position is fixed" | A fixed position draws a different built-in (`self_fixed.png`), which is not overridable. |
| M6 | The registry "uses the symbol's `scale`" | Not for `vessel-self` or the current arrows (fact 7). |
| M7 | (not mentioned) | `fsk:default` replaces the **default note marker** (a note with no `skIcon`), because `getSymbol('default')` checks overrides first. It works but isn't documented, so this catalog doesn't rely on it. |
| M8 | (not mentioned) | `ais_flag.svg` is in the AIS icon set but `layer-aisflags.component.ts` hard-codes its path, so it is not overridable. |

## 3. Route markers

| id | When FSK draws it | Rotation | Built-in size / scale / anchor |
|---|---|---|---|
| `route-start` | The first point of every route, in every *Route style*. The override replaces the bundled flag in *Flags & pins* and the drawn circle in the other styles. | Upright | 37×37, scale 0.65, anchor `[7,37]` (foot of the flagpole) |
| `route-waypoint` | Every intermediate route point **not covered by a waypoint icon**. In *Flags & pins* always. In the other styles **only when overridden**: the override then replaces the circles or arrows. | **To the leg's rhumb bearing** | 37×37, scale 0.5, anchor `[17.66,25.31]` (centre of the pin's hole) |
| `route-end` | The last point of every route, in every style | Upright | 37×37, scale 0.65, anchor `[7,37]` |

| id | Fantasy design | Priority |
|---|---|---|
| `route-end` | **Big red "X marks the spot"**: two brush strokes in red ink with a faint drop shadow on the parchment. Anchor at the crossing. | **Must**: the signature joke of the whole option. |
| `route-start` | **The Blue Peter (code flag P, "about to sail") on a staff**, planted like the stock flag. Anchor at the foot of the staff. | **Must**: pairs with the X. |
| `route-waypoint` | **A pointing hand (manicule ☞)** in ink, finger toward 12 o'clock, so FSK turns it along each leg. Alternative: a small cutlass, point up. Anchor at the middle of the hand. | **Must**: the manicule is a genuine old-map device and shows the direction of travel. |

Note: in the *Classic* and *Chevrons* styles an override of `route-waypoint`
adds a marker to points that showed only a small circle before. That is a small
behaviour change; it suits this map.

## 4. Own vessel

| id | When FSK draws it | Rotation | Built-in size / scale / anchor |
|---|---|---|---|
| `vessel-self` | Your own boat, **only when** *Settings → Vessels → Vessel icon* is **Default vessel symbol**, or *Hull type* (the override then wins over the hull/ship-type pick). Any other choice draws its built-in. Also drawn dimmed when another vessel is selected, and in track-history "ghosts". **Not** drawn when the position is fixed (that uses `self_fixed.png`). | **To heading**, with the map | Classic is 19×45 PNG, centred. The override keeps its own anchor, but its scale is the user's icon scale (0.9). |

| id | Fantasy design | Priority |
|---|---|---|
| `vessel-self` | **The captain's ship**, in three-quarter view from above and astern (or plan view): a brigantine, bow at 12 o'clock, square sails as inked arcs, and a tiny Jolly Roger at the masthead. A gold rim sets it apart from the AIS ships. Draw it at about 20×46 px, the size it will be shown at (FSK multiplies by 0.9), with the anchor at the middle of the hull. | **Must** |

Art caveat: with *actual size* on, FSK stretches the icon to the boat's real
LOA:beam ratio on each axis, whatever the view. That only matters for users
who turn *actual size* on. Art whose ship fills the canvas from edge to edge
(like the built-in monohull) distorts least. Plan view and three-quarter view
are both fine; empty margins around the ship are what to avoid.

## 5. AIS targets

How FSK picks the id (`aisVesselStyleId` + `AIS_TYPE_IDS`): focused target ›
stale (inactive) › buddy › ship class. Moored targets are coloured dots, never
icons. The class comes from the AIS ship type:

| AIS type | id |
|---|---|
| 30 fishing | `ais_fishing` |
| 31–35 towing, dredging, diving, military; 50–59 pilot, SAR, tug, law enforcement, medical | `ais_special` |
| 36–39 sailing and pleasure; 10–29 and unknown or missing | `ais_active` |
| 40–49 high-speed craft | `ais_highspeed` |
| 60–69 | `ais_passenger` |
| 70–79 | `ais_cargo` |
| 80–89 | `ais_tanker` |
| 90–99 | `ais_other` |
| (state) no update within *AIS stale age* | `ais_inactive` |
| (state) the selected target | `ais_self` |
| (state) a vessel marked as buddy | `ais_buddy` |

Every AIS id: rotates to `orientation` (heading, else COG) with the map. The
built-in is 32×32 at scale 1.0 with anchor `[17,16]` (the middle). It is never
tinted. Track-history ghosts reuse the class icon, faded.

| id | Fantasy design | Priority |
|---|---|---|
| `ais_active` | **Pirate sloop**: one mast, fore-and-aft sail as an inked wedge, black hull. The most common target in a marina. | **Must** |
| `ais_passenger` | **Spanish treasure galleon**: broad hull, three masts of square sails, gold trim. | **Must** |
| `ais_cargo` | **Merchant fluyt**: round-sterned trader with bales lashed on deck. | **Must** |
| `ais_tanker` | **Rum barge**: a long hull packed with barrels. | **Must** |
| `ais_fishing` | **Whaler**: a small hull with a net or harpoon line trailing astern. | **Must** |
| `ais_special` | **Navy man-o'-war**, the law: gun ports along both sides, ensign at the stern. Covers tugs, pilots, SAR, police and military, so "authority afloat" reads right. | **Must** |
| `ais_highspeed` | **Oared galley**: a slim hull with a fan of oars each side, so it reads as fast. | **Must** |
| `ais_other` | **Kraken**: seen from above (plan or three-quarter), head toward 12 o'clock, tentacles trailing astern, so heading stays obvious. | **Must** (kraken chosen by Joel, 2026-12-04) |
| `ais_inactive` | **Ghost ship**: the sloop outline in pale, broken ink with ragged sails, about 60% opacity in the SVG itself. The meaning fits a stale target: it may not be there any more. | **Must**: inactive has to look inactive. |
| `ais_buddy` | **Allied pirate ship**: the sloop flying a **green** pennant, the same green FSK uses for buddies. | **Must** |
| `ais_self` (the selected target, *not* your boat) | **Ship in a spyglass ring**: a red-inked telescope circle around a galleon silhouette. It replaces the class icon while selected, so it must stand out. | **Must** |

All eleven are **must** under one rule: when the AIS switch is on, *every*
non-moored target becomes a ship. A mix of pirate ships and stock arrows would
look broken. Keep all of them to the 32×32 footprint and anchor at the middle,
so the COG line and labels still line up.

## 6. Aids to navigation (AtoN)

44 ids: `real-<kind>` / `virtual-<kind>` for north, east, south, west, port,
starboard, danger, safe, special, aton (generic fallback), basestation and
weatherStation, plus the 30 wind-barb ids (M3). They rotate to `orientation`
(0 for AtoNs, so in practice upright to north). Built-in sizes: cardinals,
lateral, danger and special are 45.7×72, scale 0.4, anchor `[23,72]`; safe,
aton and basestation are the same canvas with anchor `[23,49]`.

| id(s) | Fantasy design | Priority |
|---|---|---|
| `real-danger`, `virtual-danger` | **Skull-and-crossbones rock**: an inked rock with a skull on top. Isolated danger really is "here be death". | **Nice**: the best match in the group. Leave IALA colour bands out, but keep the black and red. |
| `real-basestation`, `virtual-basestation` | **Lighthouse**, inked, with rays. | Nice |
| `real-north` … `real-special`, `real-aton`, `real-safe` (and the `virtual-` set) | Hand-inked restyles of the IALA shapes, same colours and topmarks. | **Skip**: these carry real navigation meaning, and FSK shows them over a real chart too (fact 9). 20 ids of low return. |
| `real-/virtual-weatherStation`, the 30 barbs | n/a | **Skip**: meteorological convention, and the barbs also drive the forecast wind overlay. |

## 7. Weather indicators

| id | When / how drawn | Fantasy design | Priority |
|---|---|---|---|
| `windIndicator-arrow` | Wind indicator set to *Arrow*, on the weather overlay and on meteo stations. Rotates to where the wind flows. Built-in 28×42, scale 0.78, anchor at the centre (the override uses its own scale and anchor). Not tinted. | **Fletched arrow** in ink with feathers at the tail. (A puffing "wind-head" doesn't show direction, so no.) | Nice |
| `oceanCurrentIndicator-arrow` | Ocean-current overlay. FSK sets the scale (0.65–1.15) and **tints** it blue→red by speed. Built-in 24×34. | Tapered single pen stroke, white fill for FSK tinting and dark ink outline. | Included. |
| `tidalCurrentIndicator-arrow` | Tidal overlay. FSK sets the scale assuming a **24×24** canvas and **tints** it green/yellow/red. | Same pen stroke on a 24×24 canvas. | Included. |

## 8. POI icons (notes, and waypoints in the Waypoints category)

All are upright, never rotated or tinted. 37×37 canvas, scale 0.65, anchor
`[1,37]` (the bottom-left foot of the pin). They draw wherever a user's note or
waypoint has that `skIcon`, and the override shows in lists and pickers too.
Notes appear only from zoom 10 and within the fetch radius.

| id | Fantasy design | Priority |
|---|---|---|
| `waypoint` (generic waypoint marker; 24×24, scale 1, anchor `[12,24]`) | **Dagger stuck in the map**, blade down, anchor at the tip. | **Must**: every plain waypoint uses it. |
| `anchorage` | Old fisherman's anchor with a ring and rope | **Must** (Joel, 2026-12-04: the one POI exception) |
| `marina` | **Pirate cove**: a wooden jetty with a skull lantern | Nice |
| `fuel` | **Rum barrel** | Nice |
| `hazard` | **Skull and crossbones** | Nice |
| `dive-site` | **Sunken chest with bubbles**, or a brass diving helmet | Nice |
| `business` | **Tavern sign**: a frothing tankard | Nice |
| `notice-to-mariners` | **Message in a bottle** | Nice |
| `radio-call-point` | **Parrot** (it talks) | Nice |
| `navigation-structure` | Lighthouse | Nice |
| `dock` | Wooden pier on piles | Nice |
| `boatramp`, `bridge`, `dam`, `ferry`, `inlet`, `lock`, `turning-basin`, `transhipment-dock`, `tunnel`, `waterway-guage` | Inked restyles (rope bridge, sea cave for tunnel, …) | Skip: little pirate value. Note that an unconverted built-in looks modern next to converted ones. |

Caution on this group: these restyle the user's **real** notes and waypoints
(their own anchorages, fuel docks) on every chart. That is a stronger change
than route markers. If any are chosen, they probably belong under their own
switch, or under the route/vessel one by explicit decision.

## 9. `custom:` picker symbols (new symbols, not overrides)

**Decided (S4, Joel, 2026-12-04): the plugin offers these.** Which ones ship is
still open in §11.

FSK offers every `custom:<id>` symbol in the note and/or waypoint picker by
`roles` (`getExternalNoteIcons` / `getExternalWaypointIcons`). They replace
nothing, so they are safe to ship whenever the option is on. They are also the
art for the planned v2 feature that places chart decorations from waypoint
templates: a template can point at `custom:treasure-chest`, and the renderer
draws the same art onto the tiles. Aliases (Joel, 2026-12-04): each carries
**`custom:pirate-<id>`**, which FSK's pickers list and save on the note or
waypoint, and **`pirate:<id>`**, the plugin's own name for it. FSK lists only
`custom:` symbols in its pickers, so `pirate:` alone would hide them. The
`pirate-` prefix keeps them from clashing with a user's own `custom:` symbol of
the same id (the first one FSK loads wins). They are drawn upright, never rotated or tinted.

Size and anchor (facts 5, 10 and 11):

- Show them at about **24 px tall**, the size of the built-in waypoint marker
  and POI icons. A 37×37 canvas at scale 0.65 is one way, as the built-in POIs
  are drawn. A waypoint's label then clears the art. A note's label (12 px up)
  crosses the top half of even a built-in POI icon, so for note use keep the
  readable detail low in the art.
- Anchor at the "spot": the bottom centre for objects that stand on the map
  (chest, palm, mermaid on a rock), or the middle for marks on the map itself
  (the small X, a whirlpool). With a middle anchor the art reaches 12 px above
  the point, so it clears the waypoint label (28 px) by more.
- Each SVG declares `width` and `height` as well as a `viewBox`.

| id (aliases `custom:pirate-<id>` and `pirate:<id>`) | Design | Roles | Priority |
|---|---|---|---|
| `treasure-chest` | Open chest spilling gold coins | note, waypoint | **Must** |
| `x-marks-the-spot` | A small red X, the size of a waypoint (unlike the big route-end X) | note, waypoint | **Must** |
| `skull-crossbones` | Skull and crossbones | note, waypoint | **Must** |
| `sea-serpent` | Coiled serpent, matching the chart's sprite | note, waypoint | **Must** |
| `sea-serpent2` | Horned serpent with raised coils and foam | waypoint | Included |
| `kraken` | Tentacles rising from a swirl | note, waypoint | Nice |
| `jolly-roger` | Black flag on a staff | note, waypoint | Nice |
| `shipwreck` | A broken hull with a mast askew | note, waypoint | Nice |
| `treasure-island` | A palm on a sand mound | note, waypoint | Nice |
| `sea-turtle` | Swimming turtle and wake | waypoint | Included |
| `pirate-barrel` | Castaway riding a barrel | waypoint | Included |
| `message-bottle` | A message in a bottle | note, waypoint | Nice |
| `whirlpool` | An inked spiral | note, waypoint | Nice |
| `mermaid` | A mermaid on a rock | note | Nice |
| `cannon` | A cannon on a carriage | note | Nice |
| `doubloons` | A stack of gold coins | note, waypoint | Nice |
| `here-be-dragons` | A dragon with a scroll | note | Nice |
| `compass-rose` | Compass rose, matching the chart sprite | note | Skip: it's on the chart already. |

GPX: give a symbol a `gpxSym` only where Garmin has a real equivalent, so the
choice survives a trip to a plotter. Likely candidates are `shipwreck` →
`Shipwreck` and `skull-crossbones` → `Skull and Crossbones`; confirm both
against Garmin's list before shipping.

## 10. Needs an FSK change

Things the option can't do with a symbol today, most valuable first. Each would
be an FSK issue, not a workaround in this plugin.

| # | Wanted | What blocks it | Possible FSK change |
|---|---|---|---|
| F1 | **Pirate symbols only while a pirate chart is shown** | Overrides are global (fact 9). This is the root of S1's worry about real charts. | A symbol "theme" or scope that a chart can switch on, e.g. a `symbolSet` (already listed as a deferred field in `symbols-api.md`) that the chart's metadata names. |
| F2 | Barque vs sloop by **length** | `getVessel()` picks by AIS class or state only. | **Not pursued (Joel, 2026-12-04).** Ships are chosen by AIS class only, and no FSK issue will be filed. |
| F3 | **Ships at anchor** instead of dots for moored targets | Moored targets are `Circle` styles (`AIS_MOORED_STYLE_IDS`). | Optional `ais_moored` / `ais_moored-<class>` ids, falling back to the dot. |
| F4 | **X on the active destination** when navigating to a point | The destination marker is a hard-coded `marker-green.png` (`mapconfig.ts`, `destinationStyles`). | A `course-destination` override id. |
| F5 | Own-vessel override with any icon type, at its own scale | Only for *Default vessel symbol*; scale taken from settings; *actual size* stretches it on each axis (fact 7). | Probably fine as is (the user's choice should win). At most, document it, and keep the aspect ratio under *actual size*. |
| F6 | Black flag for **flagged AIS targets** | `ais_flag.svg` is hard-coded (M8). | An `ais_flag` override id. |
| F7 | **Anchor-watch** position as an old anchor | `anchor.png` is hard-coded (`mapconfig.ts`). | An `anchor-position` override id. |
| F8 | AIS list and dialog icons to match the map | `getAisIcon()` bypasses the registry (fact 8). | Route it through `resolveDisplayIcon`. |
| F9 | **Whale sightings as sea monsters** | Specialized waypoint types refuse a bare-id override by design. | None suggested: that choice is deliberate. |
| — | MOB, SAR, aircraft and sensor targets | Hard-coded. | **Leave them**: MOB and SAR are safety markers. Aircraft as dragons would be fun, but isn't worth an FSK change. |

(F-numbering is separate from the S-decisions in REQUIREMENTS.md §12.)

## 11. Agreed list

Decided:

- **Core override list** (Joel, 2026-12-04): the 16 "must" items, each as an
  `fsk:<id>` alias:
  - Route: `route-start` (Blue Peter), `route-waypoint` (pointing
    hand), `route-end` (big red X).
  - Own vessel: `vessel-self` (the captain's ship), plus `vessel-self-right`,
    the same ship mirrored (see *Variants* below).
  - AIS: `ais_active` (sloop), `ais_passenger` (treasure galleon), `ais_cargo`
    (merchant fluyt), `ais_tanker` (rum barge), `ais_fishing` (whaler),
    `ais_special` (navy man-o'-war), `ais_highspeed` (oared galley),
    `ais_other` (kraken), `ais_inactive` (ghost ship),
    `ais_buddy` (allied ship, green pennant), `ais_self` (spyglass ring).
  - Waypoint: `waypoint` (dagger).
- **Anchorage override** (Joel, 2026-12-04): `fsk:anchorage` ships (old
  fisherman's anchor, §8). It restyles every note and waypoint that uses the
  anchorage icon, on every chart.
- **Current arrows** (Joel, 2026-12-06): `oceanCurrentIndicator-arrow` and
  `tidalCurrentIndicator-arrow` ship as a pen-stroke arrow with a white fill,
  so FSK still tints them by speed (§7).
- **No other optional overrides** (Joel, 2026-12-04): none of the other AtoN,
  weather or POI ids in §6–§8 ship. They carry real navigation meaning or restyle the
  user's own notes and waypoints on every chart.
- **AIS ships are chosen by AIS class only** (Joel, 2026-12-04). No length-based
  choice and no FSK issue for it (F2).
- **Art view rule** (Joel, 2026-12-04): rotated symbols may be plan view or
  three-quarter view, bow at 12 o'clock; never a side profile.
- **Picker symbols (S4)** (Joel, 2026-12-04): the plugin offers `custom:*` pirate
  symbols in FSK's waypoint and note pickers (§9): the turtle, barrel-riding pirate, coiled sea serpent, and the original proposals
  except `compass-rose` (Joel, 2026-12-04). Treasure chest, X marks the spot, skull and
  crossbones, sea serpent, kraken, Jolly Roger, shipwreck, treasure island,
  message in a bottle, whirlpool, mermaid, cannon, doubloons, here be dragons.
  Aliases: `custom:pirate-<id>` (pickers) and `pirate:<id>` (Joel, 2026-12-04).
- **Plugin namespace** (Joel, 2026-12-04): every symbol the plugin serves, the
  `fsk:` overrides included, carries `pirate:<id>` as its own alias. This
  replaces the `pirate-chart:<id>` alias in the REQUIREMENTS.md §12.1 draft.

- **Variants** (Joel, 2026-12-06): the captain's ship is a three-quarter view
  with the hull along the left edge, so it reads upright only while the bow
  points into the left half of the screen. Freeboard-SK (SignalK/freeboard-sk#1508)
  draws `vessel-self-right` instead while the bow points right, and falls back to
  `vessel-self` otherwise. `vessel-self-right.svg` is the same art mirrored, with
  the anchor mirrored to match. It is a *variant* in the catalog (`variantOf:
  'vessel-self'`): it follows `vessel-self`'s switch and scale and has no entry
  of its own on the configuration page. `vessel-self` stays as it was, so older
  Freeboard-SK versions keep drawing it.

**The list is complete:** 20 `fsk:` overrides (the 16 musts, `anchorage`, the
two current arrows and the `vessel-self-right` variant) and 17 picker symbols.
