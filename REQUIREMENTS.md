# Requirements: signalk-pirate-chart

> **Status: approved spec (2026-12-04).** Section 0 records the design decisions.

## 0. Design decisions

All four were decided on 2026-12-04; the rest of this document follows them.

| # | Decision | Decided | Alternative considered |
|---|---|---|---|
| D1 | Where land and name data comes from | **DECIDED 2026-12-04: per-area download of OpenFreeMap vector tiles** (§5) | One-time global OSM land-polygon download (~900 MB zip → ~1.4 GB index), as signalk-noaa-sonar-charts does |
| D2 | What the area snaps to | **DECIDED 2026-12-04: the tile grid two levels below the maximum zoom** (§4.2); the area is a set of that grid's squares (blocks), not one rectangle | The grid of the minimum zoom: the edge is identical at every zoom, but snapping is coarse and the budget explodes (Keys 9–13: 5,631 tiles vs 2,767) |
| D3 | How the chart is served | **DECIDED 2026-12-04: the plugin is its own `charts` resource provider** and serves tiles itself (§7) | Write MBTiles into charts-provider-simple's chart folder |
| D4 | Output tile format | **DECIDED 2026-12-04: WebP, 256 px** (§6.6) | PNG (3× larger), or 512 px tiles (sharper on HiDPI, ~4× render time) |

## 1. Purpose

A Signal K server plugin with an embedded web app that generates a
**decorative, pirate-style raster chart** of an area the user chooses, and
serves it to any chartplotter that reads the Signal K charts resource
(Freeboard-SK first). The chart is drawn procedurally from real geodata:
the coastline is real, so the boat's position on the chart is right, but it
is styled like an old treasure map: parchment, hand-inked coast, ripple
lines, calligraphic names, palms and compass roses. Ships and sea monsters
are not painted in: Freeboard-SK draws them from the fantasy symbols (§12).

It is for entertaining guests aboard. **It is not for navigation**, and every
surface that names it (chart description, attribution, web app) says so.

## 2. Scope of v1

In scope:
- A web app with a world map on which the user picks the chart's area as grid
  squares (any shape) and a zoom range, with a live tile budget.
- Per-area download of source data, rendering to MBTiles in the background,
  and serving the result as a chart.
- Land, coastline, ripples, parchment, place names (towns, islands) and water
  names (seas, bays, straits), all from the downloaded data.
- **Randomly placed** compass roses in open water and palms on land, from a
  per-chart-set seed. A "Re-roll" action redraws them with a new seed
  without downloading again. (Until 2026-12-04 the renderer also painted
  pirate ships and sea serpents; the fantasy symbols replaced them.)
- Several chart sets; list, progress, cancel, edit (name, area, zooms), re-roll,
  delete.

Not in v1 (see §12): placement from Signal K waypoints (planned v2),
lighthouses/reefs/depth, user-editable styles, vector output.

## 3. Runtime contract

- Signal K server ≥ 2.x with the v2 resources API (`registerResourceProvider`).
- Node ≥ 22.13 (`node:sqlite` without a flag). CI matrix: 22, 24.
- Native dependency: `@napi-rs/canvas` (Skia). Prebuilt for linux x64/arm64
  (gnu, musl), linux armv7 (gnueabihf), macOS, Windows. No build toolchain
  needed on the server.
- `package.json` keywords: `signalk-node-server-plugin`, `signalk-webapp`,
  `signalk-category-chart-plotters`.
- `"signalk-plugin-enabled-by-default": true`: the plugin does nothing
  until a chart set is created, and the web app needs the plugin running.

## 4. Chart sets and the area selector

### 4.1 Chart set

A chart set is one generated chart:

```jsonc
{
  "id": "pirate-florida-keys",          // "pirate-" + slug of name; unique
  "name": "Florida Keys",
  "minzoom": 9, "maxzoom": 13,          // 5 ≤ minzoom ≤ maxzoom ≤ 14
  "snapZoom": 11,                       // max(minzoom, maxzoom − 2)
  "blocks": [[555, 874], [556, 874], …],  // the area: tiles [x, y] AT snapZoom, any shape; sorted, unique
  "bounds": [-82.4414, 24.2069, -79.9805, 25.4830],         // around every block; [w,s,e,n]
  "seed": 1733352000,                   // decoration RNG seed
  "source": { "provider": "openfreemap", "tileUrl": "https://tiles.openfreemap.org/planet/<version>/{z}/{x}/{y}.pbf" },
  "state": "ready",                     // queued|downloading|rendering|ready|error|cancelled
  "progress": { "done": 2739, "total": 2739 },
  "error": null,
  "styleVersion": 1,                    // renderer version that produced chart.mbtiles
  "created": "2026-12-04T22:00:00Z"
}
```

The stored truth is the **set of blocks at `snapZoom`**; `bounds` is derived.
Blocks replaced a single rectangle (Joel, 2026-12-04) so a chart can follow an
irregular area such as the Florida Keys without paying for the open water and
mainland in its bounding box.

### 4.2 Blocks and snapping (D2)

The area is a set of **blocks**: tiles of the grid at
`snapZoom = max(minzoom, maxzoom − 2)`. The UI draws that grid over the map and
the user picks squares of it. Changing the zoom range moves the selection to
the new grid: each block splits into its children at a finer `snapZoom`, or
becomes its parent at a coarser one.

- **Detail levels** (`snapZoom` … `maxzoom`) cover exactly the blocks: each
  block's children, with no partial tiles.
- **Overview levels** (`minzoom` … `snapZoom − 1`) use the parents covering the
  blocks. They are rendered in full (their data is downloaded), so they also
  show some of the surroundings. Zooming in, the chart's edge settles on the
  blocks.
- Outside the blocks there are no tiles; Freeboard-SK shows the base map
  there. Compass roses are placed only where they fit wholly inside the
  rendered tiles, so none is cut off at an edge of the area.

Why not snap at `minzoom`: a z9 tile is ~0.7° wide, so the snapped area can be
several times the drawn one, and the detail levels multiply that. For the
Florida Keys at 9–13, snapping at z9 gives 5,631 source tiles (over the cap);
snapping at z11 (~0.18°, about 10 nm) gives 2,767.

### 4.3 Tile budget

One chart set = one user-started download. Its size is capped by the source's
offline-download terms (§5.2): **≤ 3,000 source tiles and ≤ 50 MB**.

Source tiles needed = Σ over z = minzoom…maxzoom of the number of distinct
tiles in the rendered tiles' one-tile rings (the tiles rendered at that zoom
plus their neighbours, §6.2). Tiles rendered = Σ of the rendered set's size:
each block's children at a detail level, the covering parents at an overview
level. For a rectangle of blocks this is `(cols_z + 2) × (rows_z + 2)` and
`cols_z × rows_z`, as in the table below.

The selector shows both counts live (e.g. "2,739 / 3,000 source tiles · ~7 MB").
Over budget, Create is disabled with a hint: lower the maximum zoom, remove
some squares, or split the area into several chart sets. The grid math lives in one shared
module used by the web app and the server; the server re-validates.

Examples for the Florida Keys as one rectangle (−82.4…−80.05, 24.3…25.45),
computed; picking only the squares along the Keys costs far less:

| Zooms | snapZoom | Source tiles | Rendered |
|---|---|---|---|
| 9–12 | 10 | 887 | 687 |
| 9–13 | 11 | 2,767 | 2,399 |
| 7–13 | 11 | 2,803 | 2,409 |
| 9–14 | 12 | 9,689 | over budget: split, or max 13 |

### 4.4 Web app

Plain HTML + JS (no framework), Leaflet with OpenStreetMap raster tiles, like
charts-provider-simple's area pickers.

- **List view:** chart sets with state, a progress bar while downloading or
  rendering, and actions: Edit, Re-roll, Cancel, Delete (with confirm).
- **Edit** (Joel, 2026-12-04: grow a chart drawn too small without deleting
  it): reopens the new-chart view with the chart's name, zooms and blocks.
  Hidden while a job runs. A rename alone just saves; a changed area or zoom
  range re-queues the chart. The id (Freeboard-SK's reference) and seed stay,
  so the unchanged part draws the same, and the old chart keeps being served
  until the new one is swapped in.
- **New chart set:** a world map with the `snapZoom` grid drawn, name, min/max
  zoom selectors (defaults 9 / 13), budget meter (§4.3), Create. The map opens
  on the boat's position (`navigation.position`), or on a fixed default view if
  the server has none. Picking the area (Joel, 2026-12-04):
  - **Click** a grid square to add or remove it. Click-and-drag pans the map.
  - **Select area** switches the next drag from panning to a selection
    rectangle; every square it touches is added. Then the map pans again.
  - **Clear all** removes every square.
  - Squares can only be clicked when the map is zoomed in far enough to show
    the grid. The click that ends a Select area drag does not toggle a square.
- Every view carries the line "Decorative chart. Not for navigation."
- Works at phone width.
- Mutating actions need a signed-in user with admin rights (§8). A read-only
  user sees the list only.

## 5. Source data (D1)

### 5.1 Why per-area vector tiles

The global OSM land-polygon file is a ~900 MB download that builds a ~1.4 GB
index: heavy on a Pi's SD card and on marina Wi-Fi, for a chart that usually
covers one cruising ground.

OpenFreeMap serves the OpenMapTiles schema built from current OSM. Its
`water` layer's `class: "ocean"` polygons come from the same OSM coastline
data as the land-polygon file (same shapes, verified side by side in the
prototype), and the same tiles carry `place` (towns, islands) and `water_name`
(seas, bays, straits) labels. Measured for the Florida Keys, zooms 7–13: about
**7 MB** in all. Each tile is pre-generalised for its zoom, so low zooms get
simpler coastlines automatically. Max source zoom is 14.

Risks, accepted: no SLA ("may discontinue at any time"); behind an interface
(§5.3) so a second provider, such as the global land-polygon file or a
self-hosted OpenMapTiles, can be added without touching the renderer.

### 5.2 Terms we must follow (OpenFreeMap ToS, "Offline Downloads")

- A download is started by the user (Create, or Retry after an error).
  The plugin never fetches tiles on its own initiative.
- **≤ 3,000 tiles and ≤ 50 MB per download.** Enforced before starting
  (§4.3) and while running (abort past 50 MB).
- **≤ 4 parallel requests.**
- A **unique User-Agent**: `signalk-pirate-chart/<version> (+https://github.com/joelkoz/signalk-pirate-chart)`.
- Attribution on every chart: "© OpenMapTiles © OpenStreetMap contributors ·
  OpenFreeMap · Not for navigation". The rendered raster is a Produced Work
  under ODbL; attribution is the obligation.
- The download resolves the TileJSON (`https://tiles.openfreemap.org/planet`)
  once and uses that versioned tile URL for every tile of the chart set.

### 5.3 Source cache

Downloaded tiles are kept per chart set in `source.mbtiles` (format `pbf`, the
bytes as received). Re-roll, Retry-render and renderer upgrades re-render from
it **offline**. A download interrupted by a restart resumes by skipping tiles
already stored; it never re-fetches a stored tile. After an edit, the same
rule means only the new area's tiles are fetched; tiles outside the new area
are deleted from the cache first, so the 50 MB cap counts only the chart's own
tiles.

## 6. Rendering

### 6.1 Seamlessness rule (must not be broken)

Every random or noisy choice (paper texture, coastline wobble, decoration
placement, label collision) is a function of **world-pixel position, zoom and
the chart set's seed**, never of the tile being drawn. Each output tile is
drawn on a padded canvas (tile + 48 px each side) and cropped, so blurs,
strokes and sprites that cross a tile edge are identical in both tiles.

### 6.2 Geometry from vector tiles

For output tile (z, x, y), use source tiles (z, x±1, y±1) at the same zoom.
That's why the download includes a one-tile ring. For each source tile:

1. Take `water` features with `class == "ocean"`; ignore lakes, rivers, ponds
   and pools in v1 (they draw as land).
2. Clip each ring to the source tile's exact square (no buffer), so adjacent
   source tiles never overlap. Edges lying on the square are **artificial**:
   they are filled but never inked or rippled.
3. Simplify (0.35 px), densify (5 px) and wobble (±1.7 px, 17 px
   wavelength) the real coastline edges, all in world px (§6.1).

Land = the canvas minus ocean. Coastline = the non-artificial ocean edges.

### 6.3 Layers (bottom to top)

1. Parchment: per-pixel value noise (grain, mottle, tea stains), sea slightly
   teal.
2. Shallow wash: blurred teal stroke along the coastline.
3. Ripples: concentric offsets of the coastline at 4, 9, 15, 22, 30 px for
   large coastlines, fewer for small islands, fading with distance.
4. Land: ochre/olive noise texture, inner edge shading, inked coastline.
5. Palms on land from z11 (sampled so they stay off the coast).
6. Decorations (§6.4).
7. Labels (§6.5).

### 6.4 Decorations (v1: random)

Compass roses only, at every zoom, so a chart viewed close in still has them.
A grid of 420 px cells in world px per zoom; each cell rolls from
`hash(cell, zoom, seed)` and about one in eight gets a compass rose at a
hashed spot inside the cell, so roses stay equally sparse on screen at any
zoom. A candidate is kept only if
its clearance box holds no land and no label, and it lies inside the chart
set's bounds.

Ships and sea monsters are **not** drawn into the chart (Joel, 2026-12-04).
Freeboard-SK draws them from the fantasy symbols (§12), where they sit on
real AIS targets, waypoints and notes.

### 6.5 Labels

Placed once per zoom for the whole chart set (greedy by priority, padded
boxes, no overlaps), then drawn in every tile they touch.

| Source | Classes | From zoom | Style |
|---|---|---|---|
| `water_name` | ocean, sea | minzoom | large, letter-spaced, sepia |
| `place` | city, town | minzoom (city) / 9 (town) | bold, with dot |
| `water_name` | bay, strait | 11 | italic |
| `place` | village, hamlet | 11 | regular, with dot |
| `place` | island, islet | 11 / 13 | italic, no dot |

A name repeated within 400 px at the same zoom is placed once. Text has a
parchment halo.

### 6.6 Output (D4)

- 256 px tiles, **WebP** (quality 82). Measured on the Florida Keys 9–13
  (2,249 tiles): 3–5 KB a tile, a 9 MB chart, against ~75 KB a tile and 168 MB
  as PNG. The source cache for the same chart set is 7 MB.
- `chart.mbtiles` with metadata: `name`, `format=webp`, `type=baselayer`,
  `bounds`, `minzoom`, `maxzoom`, `attribution`, `description`.
- Rows stored TMS (`2^z − 1 − y`).

### 6.7 Fonts and art

- Fonts bundled under `assets/fonts/` with their OFL licence files: IM Fell
  English (names), IM Fell English SC (sea names), IM Fell DW Pica Italic
  (islands, bays). No system fonts.
- Sprites are vector paths in code (compass rose, palm). The sea monster
  overlay's painted pictures (§12.7) are not part of the chart and are the one
  raster exception.

### 6.8 Off the main thread

Rendering runs in `worker_threads` (default `max(1, min(4, cpus − 1))`,
configurable), never on the server's event loop. One chart set is processed
at a time; others queue.

## 7. Serving (D3)

- The plugin registers a `charts` resource provider. `listResources` returns
  every chart set that **has a rendered chart** (`hasChart`), including one
  whose re-roll is still rendering: it keeps serving the previous chart until
  the new one is swapped in.

  ```jsonc
  {
    "identifier": "pirate-florida-keys",
    "name": "Florida Keys (pirate)",
    "description": "Decorative pirate-style chart. NOT FOR NAVIGATION.",
    "type": "tilelayer", "format": "webp", "tileSize": 256, "scale": 250000,
    "bounds": [w, s, e, n], "minzoom": 9, "maxzoom": 13,
    "url": "/plugins/signalk-pirate-chart/charts/pirate-florida-keys/{z}/{x}/{y}?v=miyhq0a8",
    "attribution": "© OpenMapTiles © OpenStreetMap contributors · OpenFreeMap · Not for navigation"
  }
  ```
- `setResource` / `deleteResource` reject: chart sets are managed in the web app.
- Tile route: reads from `chart.mbtiles`, `Content-Type: image/webp`,
  `Cache-Control: public, max-age=86400`; 404 outside the range.
- The `?v=` in the tile `url` is a tag for the chart now served
  (`Store.chartVersion`, from the time of its `chart.mbtiles`), so a re-rolled
  or edited chart isn't hidden by the tiles a browser has cached. It changes
  when the new chart is swapped in, not before, and the tile route ignores it.
  A plotter already open shows the new chart once it reads the chart list
  again (in Freeboard-SK, on a reload).
- **Access.** The server makes every `/plugins/*` route admin-only unless the
  plugin declares otherwise. The read routes (tiles, list, one chart set) are
  registered through `router.access('readonly')` (server 2.38+), so plotters
  signed in as non-admin users can load tiles. On older servers without
  `access()`, they stay admin-only.
- A re-roll replaces `chart.mbtiles` atomically (render to a temp file,
  rename), so a chart in use never serves a half-rendered mix.

## 8. HTTP routes

Under `/plugins/signalk-pirate-chart`:

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/api/chartsets` | read | list |
| GET | `/api/chartsets/:id` | read | one, with progress |
| POST | `/api/chartsets` | admin | create (`name`, `minzoom`, `maxzoom`, `blocks`); validates blocks at `snapZoom` + budget; queues |
| PUT | `/api/chartsets/:id` | admin | edit: same body and checks as create; 409 while a job runs; re-queues when area or zooms change |
| POST | `/api/chartsets/:id/reroll` | admin | new seed, re-render from cache |
| POST | `/api/chartsets/:id/retry` | admin | resume download / render after error |
| POST | `/api/chartsets/:id/cancel` | admin | stop the running job |
| DELETE | `/api/chartsets/:id` | admin | remove the chart set and its files |
| GET | `/api/settings` | read | the plugin settings (§10) |
| PUT | `/api/settings` | admin | partial update; validated, saved with `app.savePluginOptions`, applied without a restart |
| GET | `/api/symbols` | read | the symbol catalog by group, for the configuration page (§10) |
| GET | `/api/symbols/:id.svg` | read | a symbol's art at catalog size, enabled or not (the page's previews) |
| GET | `/charts/:id/:z/:x/:y` | read | tile |
| GET | `/api/chartsets/:id/water` | read | open-water check for the sea monster (§12.7): `z`, `r`, `pts=lon,lat;…` → `{ open: boolean[] }` |
| GET | `/api/ships` | read | the ships that may take part in a battle (§12.9): `box=west,south,east,north`, optional `ids=a,b` → `{ quiet, ships: [{ id, pos: [lon, lat], self, moving }] }`; 400 for a bad box |

"read" = any signed-in user, via `router.access('readonly')`; "admin" = routes
registered directly on the plugin router, which the server keeps admin-only.

## 9. Data storage

`app.getDataDirPath()/chartsets/<id>/`: `chartset.json`, `source.mbtiles`,
`chart.mbtiles`. Nothing outside the plugin's data dir. Delete removes the
directory. On start, any chart set left in `downloading`/`rendering` is
re-queued (download resumes; render restarts).

## 10. Plugin configuration

| Key | Default | Meaning |
|---|---|---|
| `useFantasySymbols` | `false` | master switch: `false` serves no symbol at all, whatever the per-symbol switches say (Joel, 2026-12-05; default off since 2026-12-06) |
| `symbols.<id>.enabled` | `true` | serve this symbol to Freeboard-SK while the master switch is on (§12); default on since 2026-12-06 |
| `symbols.<id>.aliases` | `[]` | extra `namespace:id` aliases the user gave the symbol (e.g. `fsk:real-port`), published with it while it is served (Joel, 2026-12-06) |
| `symbols.<id>.scale` | `50` | extra size, 0–100: factor `2^((scale − 50) / 50)`, so 0 = ½, 50 = as drawn, 100 = 2× |
| `pirateCompass` | `true` | show the pirate compass in Plotter Extensions hosts while Pirate Mode is on (§12.6); off keeps its overlay hidden |
| `seaMonster` | `true` | let the sea monster overlay surface while Pirate Mode is on (§12.7); its overlay is hidden only while `shipBattles` is off too (§12.9); the runtime re-reads it every 10 s while Pirate Mode is on, so no reload is needed |
| `shipBattles` | `true` | let two ships on a shown pirate chart fight now and then while Pirate Mode is on (§12.9); re-read every 10 s like `seaMonster` |
| `renderWorkers` | `0` (auto) | worker threads for rendering |

Every setting lives on the web app's **Configuration** page (Joel, 2026-12-04:
one central place to configure the plugin). The server's Plugin Config screen
has no fields; its schema description tells the user to open the web app and
press Configuration (no link needed, Joel 2026-12-04). The page's URL is
`/signalk-pirate-chart/#settings`, so a reload keeps it open.

- The page is **data-driven**: it is built from `GET /api/symbols`, which the
  server derives from the catalog (`SYMBOL_GROUPS` and `SYMBOLS` in
  `src/symbols/catalog.ts`). Adding a symbol or a group to the catalog adds it
  to the page with no web app change.
- A **Use Fantasy Symbols** switch above the groups turns every symbol off at
  once without touching the per-symbol settings; while it is off the groups
  stay editable but dimmed, with a note that nothing is served.
- **Defaults** (Joel, 2026-12-06): every symbol is selected and Use Fantasy
  Symbols is off, so a new install serves nothing until the master switch (or
  the Pirate Mode widget, §12.5) turns the whole set on. A symbol the saved
  settings don't name yet, such as one added in a later release, starts
  selected. Settings saved by 0.9.0 have symbols but no master key; they read
  as on, so those installs keep serving what they chose.
- One box per group, with **Select all** and **Clear all**. In each box, a grid
  cell per symbol: the art at the size Freeboard-SK draws it (catalog size ×
  catalog scale × the scale factor, live as the slider moves), the id of the
  built-in it replaces (or the symbol's own id with a "new" tag for picker
  symbols), a switch, and an **i** button that opens a **Scale** slider
  (0–100, default 50) and an **Also replaces** alias list.
- **User aliases** (Joel, 2026-12-06), as Chart Symbol Manager does: a symbol
  can carry extra `namespace:id` aliases, so one piece of art also replaces
  other Freeboard-SK markers (e.g. the message in a bottle as `fsk:real-port`).
  Any symbol may have them, `vessel-self` included; a variant has none of its
  own. A bare id typed by the user gets `fsk:`; the `pirate:` and `default:`
  namespaces are reserved. An alias belongs to one symbol only (the server
  refuses a save that breaks this), at most 20 per symbol. The editor suggests
  Freeboard-SK's overridable ids (`src/shared/fsk-ids.ts`) but accepts any
  well-formed alias. Aliases share the symbol's size, anchor and rotation.
  While the symbol is served, a user alias **wins** over the same alias in the
  catalog: the catalog symbol is published without it (Freeboard-SK keeps the
  first symbol it sees for an alias, so two claims would be a coin toss). A
  switched-off symbol publishes, and takes, no alias.
- Edits are a draft until **Save**. Save writes the whole settings object with
  `app.savePluginOptions` and applies it at once (no plugin restart): the
  provider lists and serves the new set, and a new thread count applies from
  the next render. Users reload Freeboard-SK to see symbol changes.
- `settingsFrom` gives every catalog id an entry (missing or malformed →
  default) and drops ids no longer in the catalog. `PUT` rejects unknown ids.
- A save from the Plugin Config screen restarts the plugin but keeps the
  settings: the admin UI resubmits the saved configuration, extra keys
  included.

## 11. Performance targets

- Measured (M3 Max, 4 workers): the Florida Keys 9–13 downloaded 2,615 source
  tiles in ~60 s and drew 2,249 tiles in ~40 s.
- A Pi 4 is expected ~5–8× slower per thread with 3 workers: roughly 5–10
  minutes for the same chart set. Measure on real hardware.

## 12. Fantasy chart symbols

> Decisions S1–S4 are made (2026-12-04). Which symbols ship is settled in
> `docs/fantasy-symbols-catalog.md` (list awaiting Joel); this section is the
> mechanics.

### 12.0 Decisions

| # | Decision | Recommendation | Alternative |
|---|---|---|---|
| S1 | How the option is exposed | **DECIDED 2026-12-04, then refined the same day: per-symbol switches, all off by default** (since 2026-12-06: all selected, behind a master switch that is off by default, §10), in two groups: "Fantasy route, waypoint and vessel symbols" and "AIS targets as pirate ships" (§10). It started as one switch per group. | One switch for everything |
| S2 | Where symbol SVGs are served | **DECIDED 2026-12-04: a public route outside `/plugins`** (`/signalk/pirate-chart/symbols/<file>.svg`), as Symbol Manager does | `/plugins/...` with `router.access('readonly')`, like the tiles |
| S3 | Vessel size (barque vs sloop by length) | **DECIDED 2026-12-04: by AIS class only; no FSK issue** | Size-aware AIS overrides via an FSK change |
| S4 | Picker symbols | **DECIDED 2026-12-04: also offer picker symbols** (aliased `custom:pirate-<id>`) in FSK's waypoint and note pickers | Overrides only |

Reasoning:
- **S1:** these overrides change markers in *every* view for *every* user of the
  server, not just when a pirate chart is shown, and FSK is many owners'
  navigation display. Route and own-vessel markers are cosmetic. Replacing AIS
  targets changes how traffic looks, so it gets its own, separate group.
- **S2:** if the SVG route were admin-only (servers before 2.38, which lack
  `access()`), non-admin users would get *invisible AIS targets*. A missing
  chart tile is cosmetic; a missing AIS icon isn't. A public route works on
  every server version.
- **S3:** FSK's `getVessel()` picks the icon by AIS ship class only (cargo,
  tanker, passenger, high-speed, special, fishing, other, pleasure/default), so
  pirate ships are chosen by class. Choosing by vessel length would need an FSK
  change; it is not pursued.

### 12.1 Behaviour

- The plugin registers a `symbols` resource provider the first time a symbol
  is enabled (at start, or when the web app enables one). Disabling them all
  from the web app leaves it registered but listing nothing; the next plugin
  restart drops it. FSK loads symbols at startup, so users reload FSK after a
  change (the configuration page and README say so).
- Every symbol carries:
  - a **fixed UUID** (a constant in code, never regenerated), so references
    stay stable across versions;
  - its own alias `pirate:<id>` (every symbol, overrides included);
  - when it replaces a built-in, the matching `fsk:<built-in-id>` alias;
  - for picker symbols (S4) only, `custom:pirate-<id>`. FSK's pickers list
    only the `custom` namespace, and the `pirate-` prefix keeps them clear of a
    user's own `custom:` symbols (e.g. from Symbol Manager).
- **What ships** (Joel, 2026-12-04; details in the catalog §9 and §11):
  20 overrides (tidal and ocean current arrows, 3 route markers, own vessel
  and its mirrored `vessel-self-right` variant, 11 AIS classes, the generic
  `waypoint`, and `anchorage` as the one POI exception) and 17 picker symbols.
  `ais_other` is a kraken.
- **Which group:** AIS overrides belong to "AIS targets as pirate ships".
  Everything else (current arrows, route markers, own vessel, `waypoint`,
  `anchorage`, and the picker symbols) belongs to "Fantasy route, waypoint and
  vessel symbols".
  `waypoint` and `anchorage` restyle the user's real waypoints and notes.
- Disabling a symbol removes it. A waypoint or note that a user gave a
  `custom:pirate-*` icon then falls back to FSK's default marker until that
  symbol is enabled again. The README says so.
- **Scale** (§10) is applied to the SVG, not to the resource's `scale`: the
  route rewrites the root element's `width`/`height` and the resource's
  `anchor` is multiplied by the same factor (anchors are in SVG pixels). That
  way it also works for `vessel-self`, whose `scale` FSK ignores. A changed
  scale adds `&s=<scale>` to the `url`, so a cached copy at the old size is
  never drawn.
- Fields per the Symbols API: `uuid`, `alias`, `name`, `description`,
  `mediaType: image/svg+xml`, `url`, `roles`, `scale`, `anchor`, `timestamp`
  (the plugin build time). Anchors sit where the built-in's do, so markers
  sit where users expect. **Default sizes** start at 1.5× the built-in each
  symbol replaces (Joel, 2026-12-04), so the art reads on the chart; Joel then
  tuned eleven of them by eye in FSK with the scale slider (§10), and those
  sizes are baked into the catalog `scale` (2026-12-04). `vessel-self` is the
  exception: FSK ignores its `scale`, so its size is the SVG's own
  `width`/`height` (40 × 92 over a 20 × 46 viewBox).
- FSK only renders a symbol whose `mediaType` is `image/svg+xml` and whose
  `url` is a **server-relative path** (`isRenderableSymbol` drops `data:`,
  absolute and protocol-relative URLs), so `url` is
  `/signalk/pirate-chart/symbols/<file>.svg`.
- **`anchor` is required on every symbol.** FSK reads it in pixels; with no
  anchor, OpenLayers' default `[0.5, 0.5]` becomes half a pixel and pins the
  marker by its top-left corner. For rotated symbols the anchor is also the
  pivot: put it at the middle of the hull.
- `getResource` accepts a uuid, a qualified alias, or an unqualified id that is
  unique within this provider; anything else is a 404 (or 400 when ambiguous).
  `setResource` / `deleteResource` reject.
- The catalog is `src/symbols/catalog.ts` (groups; per symbol: id, fixed UUID,
  group, roles, size, scale, anchor). SVGs are static files in `assets/symbols/<id>.svg`,
  written by hand (no user uploads, so nothing to sanitise). The `url` carries
  `?v=<plugin version>` so new art in an upgrade isn't hidden by caches. The route serves only names from that set.
  It answers 404 while the plugin is stopped or the symbol is disabled,
  because `app.get` routes outlive a plugin stop.

### 12.2 Art rules

- **Bow at 12 o'clock for anything FSK rotates** (own vessel, AIS targets,
  route waypoint arrows). The art may be a three-quarter view (seen from
  above and astern, hull and sails in perspective) or a plan view, as long
  as it points straight up at heading 0. A side profile (bow at 3 or 9
  o'clock) is not allowed: rotated, it points the wrong way and turns upside
  down. A three-quarter view that isn't symmetric still turns upside down for
  half the headings; the own vessel solves that with a mirrored
  `vessel-self-right` variant that Freeboard-SK draws while the bow points
  right (SignalK/freeboard-sk#1508). A variant shares its symbol's switch and
  scale and has no configuration page entry.
- **Keep what the built-in tells the skipper.** Ship classes stay distinguishable
  from each other, inactive targets still look inactive, and the focused target
  (`ais_self`) still stands out. Heading must be obvious at a glance.
- Tinted markers (current arrows) need a white fill (FSK multiplies by colour).
- `vessel-self` ignores the provider's `scale`: FSK uses the user's vessel icon
  scale (default 0.9), and with *actual size* on it stretches the icon on each
  axis to the boat's length and beam. Draw the ship to fill its canvas edge to
  edge, so a stretch doesn't leave empty margins.
- Same palette and ink as the chart renderer.
- Every SVG declares `width` and `height` as well as a `viewBox`. FSK sizes a
  marker from the image's intrinsic size × `scale`, and some browsers load an
  SVG without them as 0 × 0.
- **Size.** FSK puts no limit on symbol size (marker = intrinsic size ×
  `scale`, with a hit target that follows it). But it draws waypoint and note
  name labels at a fixed offset above the anchor (−28 px for waypoints, −12 px
  for notes), so a large picker symbol has its label printed across it.

### 12.3 Known limits

- When another provider (e.g. Symbol Manager) also claims `fsk:<id>`, FSK
  uses the first one registered; this plugin can't control that. The README
  says so.
- Moored AIS vessels are dots in FSK, not icons; they stay dots.
- Large symbols collide with their name labels (fixed label offsets in FSK,
  see §12.2), until SignalK/freeboard-sk#1472 is fixed. Until then, keep
  picker and AIS art at the built-ins' size.

### 12.4 Tests

- With `useFantasySymbols` off nothing is served, even switched-on symbols,
  and each symbol keeps its setting; a missing key reads as on.
- The provider lists only enabled symbols, keyed by UUID; lookups by uuid, qualified alias and unique bare id work; ambiguous and
  unknown ids fail.
- Every `fsk:` alias names an id FSK actually overrides (checked against a list
  in the test, taken from the catalog).
- The SVG route serves each listed file with `image/svg+xml`, 404s unknown
  names, and 404s when the symbol is disabled.
- Scale 0/50/100 gives ½/1/2×; a scaled SVG and its anchor grow together; the
  url changes with the scale. Settings: defaults per catalog id, partial
  updates, and rejection of unknown ids and bad values.
- The configuration page lists every catalog symbol exactly once.
- Every SVG parses, has a `viewBox`, and its anchor lies inside it.

### 12.5 Pirate Mode widget (Plotter Extensions)

A 1x1 Freeboard-SK widget, **Pirate Mode**, switches the pirate look on and
off in one tap (Joel, 2026-12-05). The plugin registers a read-only
`plotterExtensions` resource provider (`src/plotterext.ts`) whose manifest
requires `widgets` and `charts` (optional `display`); `listResources` returns
`{}` while the plugin is stopped. The widget page, `web/pirate-mode.html`, is
built with the web app, so the server's public web app mount serves it at
`/signalk-pirate-chart/pirate-mode.html` (no extra route). The rules live in
`src/shared/pirate-mode.ts`:

- **Which charts.** Entries of the host's `chart.list` that are this plugin's
  drawn charts, matched by chart-set id or by the served name
  (`<name> (pirate)`), since host ids are opaque. List order is the host's
  (topmost first).
- **State.** On while the topmost pirate chart is shown. The widget follows
  `chart.**` events, so the tile also changes when the user toggles the chart
  in the host's own chart list.
- **On:** show the topmost pirate chart and set `useFantasySymbols` to true.
  **Off:** hide every shown pirate chart (so none is left on screen) and set
  it to false. With no drawn pirate chart, the tile says "No chart" and a tap
  changes nothing.
- **Symbols need a host reload.** Freeboard-SK loads provider symbols only at
  start-up and sign-in, so after a tap that changes the setting the widget
  reloads the host (`ui.reload`, an optional capability; Freeboard-SK
  3.6.0-beta.3 and later). The tile shows its new state and "Reloading…" for
  1.5 s first, which also gives the host time to save the chart change it
  just made (a guess until the host waits for its own saves,
  SignalK/freeboard-sk#1584). Only that host reloads; other screens keep the
  old symbols until reloaded. A tap that changes only the chart (the setting already matched,
  or a non-admin user) doesn't reload. On a host without `ui.reload`, or if
  the call fails, the tile says "Reload to change symbols".
- **Admins only for symbols.** The settings `PUT` is admin-only; for other
  users the tap still switches the chart and the tile says "Symbols: admin
  only".
- **Look.** A translucent dark card like the host's widget panel; its opacity
  follows the host's `display` panel opacity.
- **Tap vs. press and hold.** The host's press and hold opens the widget's
  dialog (to move or remove it), and pointer events in the iframe are
  invisible to the host, so the widget tells the two apart itself
  (`pressKind`, `GESTURE`): a **tap** is a press released within 500 ms that
  moved no more than 10 px; a **hold** of 1.5 s opens the dialog
  (`ui.openConfigPanel`) while the finger is still down and never toggles.
  A slow press released in between, or a drag, does nothing, so a hold let go
  too early can't flip Pirate Mode by accident. Right-click opens the dialog
  too (as on the host's empty cells); Enter/Space on the focused tile is a
  tap; a touch hold never shows the browser's own menu.

Tests: chart matching (by id, by name, not-yet-drawn sets excluded, host
order kept), the on/off changes and state, when a tap
reloads the host (`shouldReloadHost`), the manifest (`ui.reload` optional,
never required), and the tap / hold / nothing boundaries.

### 12.6 Pirate compass (Plotter Extensions)

While Pirate Mode is on, a pirate compass rose sits in the bottom-left corner
of the chart and turns with it, so its N always points north (Joel suggested a
compass drawn by the plugin as a map overlay, 2026-12-06). The host's own north
arrow stays as it is; the Plotter Extensions API cannot replace it.

- **How.** An image overlay, `pirate-compass` (band `aboveResources`), drawn
  by the plugin's one overlay runtime (§12.8). Manifest capabilities
  `background.iframe`, `overlays.image` and `map` are optional: a host
  without the first two still gets the widget; without `map` the rose sits
  further in (see *Following the view*).
- **Where.** The host asks for a north-up image of the box around the view
  and turns it with the map. The runtime works out the screen's size from
  that box (taking off the host's padding, `HOST_PAD`: 10 % a side or the 5°
  corner swing, as Freeboard-SK pads), finds where the screen's bottom-left
  corner falls in the image, and draws the rose there north-up, `insetX` /
  `insetY` CSS px in from the corner (`COMPASS` in `src/shared/compass.ts`).
  Near 45° the box can't tell width from height, so the last clear aspect is
  used. The rose is always drawn whole, inside the image.
- **Following the view.** A pan inside the host's margin (the map following
  the vessel) earns no new request: the host moves the last image with the
  chart. The runtime follows the host's `map.view` event, which fires each
  time the view settles, and sends a live frame for the latest request with
  the rose drawn at the screen's corner for the view's new centre
  (`rosePosition`'s `center`). A move under 2 px sends nothing; a live frame
  the host throttles is tried once more 250 ms later, and only once: the host
  refuses live frames while the view moves (most of the time while it
  glides after the vessel), and the next `map.view` brings a frame anyway.
  A frame that fails to draw or send is logged and does not stop later ones.
  On a client too slow to draw a frame within the host's still moment
  between glides, follow frames can all be refused; the rose then rides
  with the chart (up to the pan margin) until the next request.
  On a host without
  `map`, the rose sits further in by the host's pan margin (`panMargin`), so a
  pan inside it cannot carry the rose off screen. Every Freeboard-SK with
  image overlays (3.4+) emits `map.view` (3.1+), so `map` is taken to mean
  the event comes.
- **Turning.** On a rotated map (head-up) the host asks for a new image only
  once the rotation has moved more than 5°; until then it turns the last
  image with the map. A host that reports the map's `rotation` in `map.view`
  (signalk-plotterext-bus 0.31+) says how far it has turned once the view
  settles: the runtime then sends a live frame with the rose drawn on its
  corner at that rotation and the pirate upright (`rosePosition`'s
  `followsTurn`, from the first `map.view` that carries a rotation), when
  the rose moved 2 px or more or the map turned 0.5° or more since the last
  frame the host took (`COMPASS.followRad`); a refused frame does not count,
  so the next `map.view` always sends another. On a host without it the rose
  swings about the screen's centre by its distance from the centre × sin 5°,
  so on a rotated map it sits further in by whatever of that swing its inset
  does not already cover (`turnInset`), and stays whole on screen. North-up
  it sits exactly on its corner. (The pan-margin fallback already covers the
  swing.)
- **When, and what it costs.** Only while Pirate Mode is on (the topmost
  pirate chart shown) and the **Pirate compass** setting (`pirateCompass`,
  default on, Configuration page) is on; otherwise its layer is hidden and
  costs nothing (§12.8). Before it hides, one empty live frame is sent. The
  pictures and the compass's code load the first time it is wanted.
- **The pirate.** Above the rose, a pirate (a skull with an eye patch in a
  tricorn, over a cutlass) stays upright on screen whatever the map's
  rotation: it is drawn turned back by the map's rotation (the one `map.view`
  last reported, else the request's), centred above the rose with its
  cutlass just over the rope, 1.6 × the rose's radius wide
  (`piratePosition`, `pirateSize`). On a host that does not report the
  rotation, it can lean between new images (turns under the host's 5°
  threshold) by up to that much.
- **Look.** Two painted pictures: `assets/compass-rose.webp` (384 px square,
  north up, centred on the dial; `ROSE_ART` gives the rope ring's radius), a
  watercolour 16-point rose in a knotted rope ring with the skull and
  crossbones at its heart; and `assets/compass-pirate.webp` (`PIRATE_ART`).
  Both are drawn with a soft shadow; the rose once per pixel ratio, then
  copied into each frame. Without the pictures the frames stay empty.
- **Known limits.** During a pan, zoom or turn the host moves the last image
  with the map, so the rose slides and snaps back once the view settles; in
  head-up it can swing a little toward the screen's edge until then. The
  host reports a settled view only when the rendered bounds change, so a turn
  that leaves them as they were (from +θ to −θ about an unmoved centre) is
  not followed until the next change. On a host whose `map.view` carries no
  rotation, a turn under the host's 5° threshold earns no new request, so
  until the next one the rose can sit a little along an arc from its corner
  and lean by up to that much; `turnInset` keeps it whole on screen. Vessels and AIS targets are drawn
  above overlays and can cover it.

Tests: the screen size read back from a request built as Freeboard-SK builds
it, at any clear angle and (with the aspect) near 45°; the rose on its screen
corner at any rotation; on the corner of a view that moved inside the
host's margin, at any rotation and across the antimeridian; with the pan
margin, still on screen after a margin-sized pan; on a rotated map, still
whole on screen after a 5° turn either way, at common screen sizes; when the
host reports the turn, exactly on its corner at the rotation now, with the
pirate upright and straight above it; north-up
exactly on its corner; never off the image; the
pirate straight above it and upright at any rotation; `mercator`; the
pictures' sizes; the setting; the manifest. The test's fake host hard-codes
Freeboard-SK's padding (10 %, 5°) rather than reading `HOST_PAD`, so a change
on either side shows.

### 12.7 Sea monster overlay (Plotter Extensions)

Now and then a sea monster surfaces in the open water of a shown pirate chart,
picked at random each time: a sea serpent, a kraken (with a rum bottle or a
tricorn), a whale (spout and Jolly Roger) or a shark (eyepatch and earring).
It is an animated **image overlay** (`overlays.image`, with live frames)
drawn by the plugin's one overlay runtime (`background.iframe`, §12.8).
These capabilities are `optional` in the manifest: a host without them still
gets the Pirate Mode widget, just no monster. The rules and the art catalog
live in `src/shared/sea-monster.ts`, the drawing in `web/src/monster-art.ts`.

- **Art.** Painted pictures in `assets/monsters/*.webp` (transparent, facing
  right, ~400 px wide, under 120 KB each), listed in `MONSTER_ART` with their
  size and **water line**, the row where the body meets the water. A kind has
  one or more looks (the kraken's bottle or hat, picked at random); a look has
  optionally a surfacing pose (the shark's fins, the serpent roaring, the
  whale's back like an island, the kraken's arms coming up from its
  whirlpool), optionally a burst pose (the shark low in the water, before it swims lunging), the pose it swims
  in, optionally a pre-dive pose (the shark banking, the whale rolling
  head-down), and optionally a diving pose (a tail, fluke or arms going under; all four have
  one, the kraken's whirlpool picture serving as both its surfacing and its
  diving pose). The pictures are AI-generated (Google Gemini) and supplied by the
  contributor for this project; they are the one exception to code-drawn art
  (§6.7), since the overlay is not part of the chart tiles.
- **Drawing.** Each picture is split at its water line. The body above it
  rises out of the sea, clipped at the line, with a gentle bob and rock; it
  runs 10 image px past the line, under the painted water, so no seam opens.
  The painted water below the line stays put and fades in. It rises in its
  surfacing pose and holds it until 27% of the surfacing (well after it is
  up), then changes to its swimming pose; one with a burst pose shows that
  first, until 38%. From 66% one with a pre-dive pose shows it; at 76%,
  still fully up, it changes to its diving pose, the pose that slides
  under. Each change of pose is a cut of about 0.1 s (`POSE_CUT`), never a
  slow blend, which would show two half-clear monsters on top of each
  other; only the painted water under the poses blends, over about 0.8 s
  (`WATER_BLEND`). A surfacing faces one way
  throughout: mirrored if its path ends left of where it starts **on
  screen** (on a rotated map that is not west), never flipped mid-swim, even
  where the curve swings past the vertical. Only a head-up turn that turns
  the path around on screen (more than 30° past the vertical the other
  way, `facingNow`) turns it, so it never swims backwards. Each kind has a
  width on screen (130–150 CSS px), whatever the zoom.
- **Upright at any rotation.** The host turns the north-up image with the
  map, so the monster (and its ripple rings) is drawn turned back by the
  map's rotation, like the compass's pirate (§12.6): the one `map.view` last
  reported, else the request's. In head-up it swims upright with its water
  line level. On a host that does not report the rotation, it can lean
  between new images (turns under the host's 5° threshold) by up to that
  much.

- **When, and what it costs.** Every 30–90 s (uniform), while Pirate Mode is
  on and the `seaMonster` setting (§10, a switch on the Configuration page)
  is on, and the host shows the overlay (visible, not suspended). With the
  `shipBattles` setting off too, or Pirate Mode off, the layer is hidden and
  costs nothing (§12.8). Its `preferredLiveInterval`
  (66 ms) makes it, with the ship battles that share it (§12.9), the host's one
  animated overlay (Freeboard-SK animates one
  at a time, `MAX_ANIMATED_OVERLAYS`) whenever it is shown: all of a Pirate
  Mode session with either setting on, not only while it surfaces, since
  hiding it between surfacings would save the host's config each time. It
  also takes an active-overlay slot beside the compass's (two of the four).
  That is by choice: Pirate Mode is a view for guests, where wind particles
  or currents animating under a sea serpent are not needed. Hidden (Pirate
  Mode or both settings off) it gives both slots back.
  Turning off stops a surfacing and sends one empty live frame. The
  monster's code loads the first time it is wanted, its surfacing timer runs
  only while it is wanted, and a look's pictures load the first time that
  look surfaces; if they can't be loaded it skips the turn. A surfacing lasts 9 s: it rises and fades in (first 15%), swims
  along its path, and sinks and fades out (last 20%). A ripple ring spreads
  as it surfaces and as it sinks, centred under the visible body of the
  pose showing (`bodyX` in the catalog, e.g. under a diving tail) and moving
  with it.
- **Where.** Only over the topmost **shown** pirate chart drawn in the
  view, so it follows Pirate Mode and the host's chart list without its own
  switch. The path is a quadratic Bézier, 160–260 CSS px long, bent sideways,
  its ends kept 70 px inside the **screen**. The host's image is padded
  beyond the screen and, on a rotated map, is the north-up box around it, so
  the path is picked on the screen (its size read back from the request with
  the compass's `screenSize`) and turned into the image (`screenToImage`),
  about the view's centre and at the map's rotation as the last `map.view`
  reported them: a pan inside the host's margin or a turn under its
  threshold brings no new request, and a path placed for the old view could
  start off screen. If the view moves away while a plan waits on the server
  or the pictures (a new request, or a pan and turn that shift the screen by
  `MONSTER.planShiftPx`, 35 CSS px, or more), it is made once more for the
  new view, and otherwise the turn is skipped; a smaller shift keeps the
  plan, so following the vessel on a slow server still gets a monster. The
  chart sets are read afresh for each plan, so a chart that finished
  re-rendering, or was edited to new bounds, counts at once.
  Across the antimeridian the host's padded image runs past ±180°: the path
  keeps its longitudes continuous (so it is sampled the short way), the
  water check is sent them wrapped into -180..180, the monster is drawn in
  the image's copy of the world, and a chart or view box that crosses 180°
  (`west > east`) still counts as overlapping (`boundsOverlap`).
  Six candidate paths are tried per surfacing
  with **one** water check for all their points (7 per path); the first path
  that is open water all along is used, and with none it skips this turn.
- **Open water** means what the chart shows: the point is in the chart's
  ocean polygons at the chart zoom nearest the view, with no coastline within
  50 CSS px (about half a monster) (in world px at that zoom), and the whole box lies inside the
  drawn chart. The server answers from the chart set's cached source tiles
  (`src/water.ts`, the renderer's own geometry) and never fetches; it only
  answers for a `ready` chart, and drops its open file when the chart is
  re-rendered, edited, deleted or the plugin stops. It does not check when
  the view is so far from the chart's zooms that the clearance would exceed
  128 world px (`WATER_MAX_RADIUS`; inside the chart's zooms it is at most
  about 71). A check decodes its tiles on the server's event loop, so it is
  bounded: at most 42 points (`WATER_MAX_POINTS`, the six paths' samples) and
  at most 48 distinct source tiles (`WATER_MAX_TILES`, counted with
  `waterTiles` before any tile is read; a larger check gets a 400). A screen
  of six paths needs about 20 tiles; the runtime drops candidate paths until
  its check fits, which matters only when the view is well below the chart's
  zooms.
- **Frames.** The overlay asks for density 1 (`preferredPixelRatio`): every
  frame covers the whole padded viewport at 15 fps for a monster about 150
  px wide, and painted art loses little at density 1, while a high-density
  screen draws and sends a quarter of the pixels.
  The host asks with `overlay.request`; while wanted the runtime
  answers every request (an empty image between surfacings) and during a surfacing sends
  live frames, one in flight, at the host's granted `liveInterval` but never
  faster than its own `preferredLiveInterval` of 66 ms. The host refuses a
  live frame that comes sooner than that interval after the last one it
  took, so the runtime paces from the last accepted frame plus a small
  margin (8% of the interval, at least 3 ms) (`LivePacer`). It also refuses
  every live frame while the view moves, which while it follows the vessel
  is most of the time (Freeboard-SK glides for 90% of each position update).
  So after a refusal the runtime tries once more after 8 ms, then waits the
  interval, and after 3 refusals in a row waits until the view settles
  (`map.view`, a new request, or at most 1 s) instead of drawing frames only
  to have them thrown away. It logs the frame rate it got after each
  surfacing (at debug level). The empty frame that ends a surfacing is paced
  the same way and tried up to 10 times, waiting out a glide, so the last
  frame does not stay up. If none is taken (the map held or dragged for
  longer), it stays owed: the next settled `map.view` sends it again, and
  the answer to any request settles it, if it was drawn empty. The path is kept in
  lon/lat, so the monster stays put on the map while the view moves. Hidden
  or suspended, it stops at once and drops its canvas.
- **Not navigation data.** It is decoration in the overlay band above the
  charts, which the host keeps below vessels, AIS targets and alarms; the
  user can hide or fade it from the host's layer controls.

Tests: the setting's default and update; all four monsters picked about
equally, and every look of the kraken; every catalog picture is a WebP of
its stated size with its water line in the lower half and its body
inside it, and every file is in
the catalog; it rises in its surfacing pose (the shark fins first, the
serpent roaring, the whale back first, the kraken arms first); a burst pose
follows the surfacing pose, and a pre-dive pose comes right before the
dive, both only while fully up, and no two poses overlap; poses change in
a cut of under two frames; live frames are paced
past the granted interval, with one quick retry after a refusal and a wait
for the view after three, so a host gliding after the vessel 90% of the time
sees a few dozen refused frames per surfacing, not hundreds; a surfacing keeps one facing, from where it
starts to where it ends, even on a curve that swings past the vertical; on a
map turned upside down it faces the way it swims on screen, not in the
image, and turns when a turn mid-surfacing turns its path around, not on a
small one; a path picked on screen comes back onto the screen once a host
padding and turning its image as Freeboard-SK does shows it, at any rotation;
every monster has a diving pose, which takes over while still up and never
overlaps the surfacing pose; the 30–90 s wait; rise / swim / sink and the two ripples; random paths
keep their length and margin and bend, also on a narrow portrait screen; px ↔ lon/lat through a request box;
across the antimeridian (points wrapped for the server, drawn in the image,
boxes that cross 180° overlap);
the check zoom and clearance; the points format; the water route (404
before the chart is finished or without source tiles, 400 for a bad zoom,
clearance or point list and above the tile cap, all without opening the
source tiles; a screen of six paths fits the cap); the water check on an
all-ocean source (open inside, closed near the edge, outside and at another
zoom) and on the real fixture (both open water and land); the manifest
(declared hidden, density 1, no `overlays.animated`).

### 12.8 The overlays' runtime, and what it costs when off

The compass and the sea monster are drawn by **one** background runtime,
`web/overlays.html` (`web/src/overlays.ts`), served at
`/signalk-pirate-chart/overlays.html`: the manifest's one `background` entry,
`pirate-overlays`, which both overlays name as their `runtime`. A client loads
one hidden page (about 16 KB of script) however many of them are on. Rule:
**a switched-off overlay costs the user next to nothing.**

- **Hidden while not wanted.** Each overlay is declared `visible: false`. The
  runtime shows it (`overlays.setVisibility`) when it becomes wanted (Pirate
  Mode on and its setting on) and hides it when it no longer is
  (`web/src/overlay-switch.ts`). Hidden, the host asks for no frames and the
  overlay takes none of its active-overlay slots; a request that still
  arrives for an overlay that is not wanted goes unanswered. After a reload
  with the layer already shown, the host replays its request once, before
  the overlay's code has loaded: the switch keeps the latest such request,
  drops it when `overlay.state` says hidden or suspended, and hands it to
  the overlay once it is wanted, so the overlay appears without waiting for
  the view to move. Until then (loading, preparing its pictures, or
  switched off) only the latest request is kept. Each
  `setVisibility` is a config save on the host, so the runtime reads the
  host's visibility at start-up (`overlays.list`), follows `overlay.state`,
  and calls it only when that differs from what is wanted: a client that
  loads with Pirate Mode off saves nothing. It acts only on a change of
  wanted, so a user who hides a layer by hand while Pirate Mode is on keeps
  it hidden until Pirate Mode is next switched or the page reloads; the
  setting is the real off switch. If the host refuses, the next check tries
  again.
- **Loaded when first wanted.** An overlay's code (a separate chunk) and its
  pictures load the first time it is wanted; one that is never switched on
  is never downloaded.
- **One check for both.** On `chart.visibility` / `chart.order` events and on
  a timer: every 10 s while Pirate Mode is on, every 60 s while it is off.
  Each check reads the host's own chart list (no request to the server), the
  plugin's chart sets only when the host's chart ids change (the sea monster
  reads them afresh when it plans a surfacing, §12.7), and the
  settings, once for both overlays, only while Pirate Mode is on (if they
  can't be read, e.g. not signed in, nothing changes). A check asked for
  while one runs runs once more after it, so the last event of a Pirate Mode
  tap is not missed. One subscription per event serves both overlays (the
  host delivers an event once per subscription).
- **While on.** A shown overlay holds a host slot for as long as it is
  shown: each takes one of the host's four active-overlay slots, and the
  sea monster is also the host's one animated overlay, for all of a Pirate
  Mode session with its setting, or the ship battles' (§12.9), on (§12.7),
  not only while something plays.
- **What remains.** The hidden page itself loads in every client of a host
  that runs background iframes; the manifest cannot make that conditional.
  With Pirate Mode off that page makes one host-local call a minute; with
  Pirate Mode on and both overlays off, one settings read every 10 s.

Tests: the manifest has one background runtime, which both overlays use, and
both are declared hidden; with a fake host, the switch calls `setVisibility`
only when the host's visibility differs from what is wanted (not at all on a
load with Pirate Mode off), not again for an unchanged wanted, and again
after a refusal.

### 12.9 Ship battles (Plotter Extensions)

Every 40–100 s, while Pirate Mode is on and the `shipBattles` setting is on,
two ships shown on the pirate chart fight: AIS targets, or one of them and
your own boat. On by default, like the sea monster. It is make-believe on real
ships, hence the rules below on who takes part and when it stops.

- **Rules** (`src/shared/battle.ts`). Both ships lie where a shown
  pirate chart is drawn (its blocks, not the box around them:
  `src/shared/coverage.ts`), at least 50 CSS px inside the screen and 75–600 px
  apart. Your own boat's battles get a 35% share when it has an opponent, and in 80% both ships
  are under way (0.3 m/s or more; your own boat always counts) when two such
  are in range (this goes first), or it would all happen among the boats in a
  harbour. The whole battle is planned before the first shot (`planBattle`):
  the ships fire in turn, each shot hits with a chance of 35%, a miss lands
  40–62 px beside or beyond the target and is answered, a hit sets the target
  on fire for 11 s and ends it, and after 6 misses both give up.
- **Who takes part** (`src/ships.ts`, on the server, as a host streams only
  the own boat's data to an extension). AIS targets with a position under 6
  minutes old (Freeboard-SK's stale age; 9 for a ship already fighting, so a
  late report does not end a battle), whatever their speed: many lie still
  without saying so, and Freeboard-SK draws them as ships. Your own boat also
  at anchor or moored. Never:
  AIS-SART, MOB and EPIRB beacons, search and rescue aircraft and vessels,
  medical transports, and any ship aground, not under command, anchored or
  moored. At most 60 ships, nearest the middle of the box, but always the own
  boat and (`ids`) the two of a battle that is on.
- **It stops for real trouble.** The route answers `quiet`, and no battle
  starts, while any own-boat notification is in state `alarm` or `emergency`
  (another source's than the current one counts for an hour); for an hour after a distress call from any vessel (the
  parsers put a DSC one on the caller, under the nature of its distress, with a
  message but no state, and never clear it); and for 10 minutes after a
  distress beacon was heard in the view (`vessels` or `sar`). A ship with a
  distress or an alarm of its own stays out whatever its age. A running
  battle reads the ships again every 3 s, to follow them, and ends at once on
  `quiet`, when either ship is gone or no longer where a shown chart is drawn, or
  when the read fails or takes over 5 s.
- **One stage.** The host animates one overlay at a time, so battles share the
  sea monster's (`web/src/stage.ts`; its id stays `sea-monster`, as hosts save
  the user's choices under it). Monster and battle are **acts**: each has its
  own setting and timer, its code loads when it is first switched on, and one
  whose turn comes while the other plays tries again 5 s later. The overlay is
  shown while either setting is on.
- **Drawing** (`web/src/battle-art.ts`), all in code, no pictures: a function
  of the time since the battle began. The host keeps overlays under ships, so
  flames and smoke rise from behind the symbol and lick out beside it (1.45×
  for the larger own boat). Drawn turned back by the map's rotation, so smoke
  rises up the screen in head-up too.
- **Known limits.** The plugin cannot tell which AIS targets the host hides
  (filters, zoom), so a hidden ship can fight. Each client has its own battles.

Tests: the setting's default and update; the wait; turns, hits and draws over
500 battles; pairs on screen and in range; the own boat's share; screen ↔
lon/lat at any rotation and across the antimeridian; box parsing; who takes
part, who never does, alarms from any source, DSC distress, beacons, and the
cap. The stage with fake acts and a fake host: one act at a time, a scene cut
short by its setting, by the host hiding the layer and while still planning, the
empty frame at the end, a failed load tried again; and a battle that ends on
`quiet`, a failed read, or a ship gone or off the chart.

## 13. Non-goals (v1)

- Placement from Signal K waypoints. **Planned v2:** templates
  `pirate:treasure | danger | monster | legend` (Structured Resources,
  SignalK/signalk-server#3407), with fields in `feature.properties`; a changed
  waypoint re-renders only the tiles it touches.
- Lighthouses, reefs, depth, lakes and rivers as water.
- Style editing in the UI. Vector-tile output. Zooms above 14.

## 14. Test plan

Unit (`node --test`):
- Grid: lon/lat ↔ tile, the `snapZoom` rule, snapping outward, detail levels
  nesting exactly, overview levels covering, TMS row flip, source and render
  counts (including the ring); the Keys table in §4.3 as fixtures.
- Budget: 3,000-tile cap at the boundary (2,999 / 3,000 / 3,001); server
  rejects an over-budget create even if the client allowed it.
- Downloader (mocked `fetch`): never more than 4 requests in flight; the
  User-Agent is sent; abort past 50 MB; resume skips stored tiles; one
  TileJSON resolution per chart set; a 5xx/429/network failure is retried at
  most twice, a 4xx fails at once.
- Geometry: clipping marks edges on the tile square as artificial; a polygon
  crossing two source tiles yields coastline with no artificial edges inked.
- Decorations: compass roses are placed at a detail zoom (z12), and each
  lies wholly inside the rendered tiles.
- Determinism: same chart set + seed → byte-identical tiles; a new seed
  changes decorations only.
- Seams: render adjacent output tiles on padded canvases and diff a band either
  side of each shared edge. Anti-aliasing may round a few pixels differently
  (paths are built from neighbours in a different order); the test bounds it at
  ≤ 6/255 per channel and < 1% of edge pixels.
- Sea monster: see §12.7.
- Provider: lists only ready chart sets; tile route 200/404; atomic re-roll.
- Edit: growing an area fetches only the new source tiles; shrinking fetches
  nothing and prunes the cache; the seed is kept. Reopening a chart's bounds
  snaps back to its tiles.

End-to-end (manual, before each release): on an independent dev server, create
a small chart set, watch progress, open it in Freeboard-SK at min and max
zoom, edit (grow the area), re-roll, delete. Place the Pirate Mode widget and
tap it off and on: the chart hides and shows and the symbols setting follows;
untick the chart in the host's chart list and the tile turns off; a press and
hold opens the widget's dialog without toggling. Pirate compass: with Pirate
Mode on, the rose and pirate show in the bottom-left corner; follow the boat
underway and the rose returns to its corner after each recentre; in head-up
it turns with the chart and the pirate stays upright; turning the setting off
hides it within 10 s; with Pirate Mode off the overlay is hidden and the
browser fetches neither the pictures nor the chart-set list on the timer. Sea monster: with Pirate
Mode on, wait for a surfacing in north-up and in head-up on a turned
course: the monster swims upright and stays on screen; with Pirate Mode or
the setting off its layer is hidden and no monster picture is fetched.

## 15. Assumptions and defaults

- Defaults: minzoom 9, maxzoom 13; WebP q82; 256 px tiles.
- OpenFreeMap TileJSON at `https://tiles.openfreemap.org/planet`.
- Place-name language: the `name` tag (local language) in v1.
