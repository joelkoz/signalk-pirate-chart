# Agent Instructions

`signalk-pirate-chart` is a Signal K server plugin + web app that generates a
decorative, pirate-style raster chart of a user-chosen area and serves it as a
Signal K chart. **Not for navigation.**

## Read order

1. `REQUIREMENTS.md`: the authoritative spec and test plan. If code and spec
   disagree, the spec wins until it is deliberately changed.
2. This file: layout, commands, and the rules below.
3. `README.md`: the user-facing description only.

## Repository layout

```
src/
  index.ts            plugin entry: lifecycle, charts provider, routes
  jobs.ts             one-at-a-time queue: download → render → atomic swap
  store.ts            chart-set persistence (one dir per chart set)
  mbtiles.ts          MBTiles read/write (node:sqlite)
  mvt.ts              minimal vector-tile decoder (dependency-free, CommonJS)
  shared/grid.ts      tile math, snapping, budget: imported by server AND web app
  shared/types.ts     ChartSet and API types shared with the web app
  shared/settings.ts  plugin settings model, defaults, validation, scale factor (server AND web app)
  source/openfreemap.ts  the downloader; enforces the source's terms
  render/             renderer: geometry, noise, sprites, labels, fonts, worker pool
  symbols/            fantasy symbols: catalog (groups, fixed UUIDs) + Symbols API provider
  plotterext.ts       Plotter Extensions manifest (the Pirate Mode widget, the sea monster and pirate compass overlays)
  water.ts            open-water checks for the sea monster, from a chart set's cached source tiles
  ships.ts            which ships may take part in a ship battle, from the server's data model
  shared/coverage.ts  where a chart set is really drawn (its blocks, not its bounds)
  shared/battle.ts    ship battle rules (turns, hits, picking a pair) and screen math
  shared/sea-monster.ts  sea monster rules and art catalog (timing, paths, phases, map math)
  shared/pirate-mode.ts  Pirate Mode rules: which host charts are ours, on/off changes
  shared/compass.ts   pirate compass geometry: screen size and rose position from an overlay request
web/                  web app (plain TS + Leaflet, built by Vite); pirate-mode.html is the widget page,
                      overlays.html the one background runtime of the compass and of the stage (web/src/stage.ts)
                      the sea monster and the ship battles share
assets/               app icon, bundled OFL fonts, symbols/*.svg, monsters/*.webp (sea monster art),
                      compass-rose.webp + compass-pirate.webp (pirate compass art)
test/                 node --test suites; test/fixtures holds real OpenMapTiles data
tools/                dev tools: make-fixture.ts, preview.ts (render a mosaic), symbol-sheet.ts
public/, plugin/      build output (gitignored)
```

## Build / test / run

- `npm run build`: server (`tsc` → `plugin/`) and web app (Vite → `public/`).
- `npm test`: builds, typechecks the web app, compiles tests to `.test-build/`,
  runs `node --test`. Renderer tests use `test/fixtures/big-pine-z12.mbtiles`.
- `npm run dev`: the web app on Vite with `/plugins` proxied to `SK_URL`
  (default `http://localhost:3000`).
- Preview a render without a server: `npx tsc -p tsconfig.test.json && node
  .test-build/tools/preview.js test/fixtures/big-pine-z12.mbtiles 12 out.png`.
- Symbol sheet (a wide PNG of every fantasy symbol, for release posts):
  `npm run symbol-sheet [-- out.png]`, default `symbol-sheet.png` (gitignored).
  It is built from the catalog; a new symbol group needs a panel in the tool.
- Run in a server: link the checkout into the server's `node_modules` and
  restart it. The plugin is enabled by default.

## Engineering rules (must not be broken)

1. **Seamless tiles.** Every random or noisy decision (texture, coastline
   wobble, decoration placement, label collision) is a function of world-pixel
   position, zoom and the chart set's seed, never of the tile being rendered.
   Tiles are drawn on a padded canvas and cropped. Any change to the renderer
   keeps the seam test green.
2. **Source terms.** OpenFreeMap tiles are fetched only inside a user-started
   download: at most 3,000 tiles and 50 MB per download, at most 4 requests in
   flight, with the plugin's unique User-Agent. Never prefetch, never fetch
   outside a chart set's computed tile list, and keep retries bounded (today:
   two per tile, for 5xx/429/network failures only).
3. **One grid module.** Snapping and budget math live only in
   `src/shared/grid.ts`; the web app and the server import the same code.
   The server re-validates every create.
4. **Never render on the event loop.** Rendering runs in worker threads.
5. **Not for navigation** stays in the chart description, attribution, and
   web app. Don't remove or soften it.
6. **Atomic replacement.** A re-render writes a temp MBTiles and renames it;
   a chart in use never serves a mix.
7. **Attribution** (OpenMapTiles, OpenStreetMap contributors, OpenFreeMap)
   travels with every chart: resource metadata and MBTiles metadata.
8. **Bundled fonts only.** No system fonts; every font ships with its licence.
9. **Symbols:** UUIDs in `src/symbols/catalog.ts` never change once released.
   Every SVG declares `width`, `height` and `viewBox` matching its catalog size.
   Anything FSK rotates points its bow at 12 o'clock (no side profiles).
   The configuration page is built from the catalog: add a symbol (or group)
   there and nowhere else.

## Conventions

- PR titles: `type(scope): imperative description` (e.g.
  `feat(render): add compass roses`). One logical change per PR.
- Never bump the version in a feature PR.
- Keep these docs standalone: no references to any developer's local folders.
