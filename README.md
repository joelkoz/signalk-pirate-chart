# Pirate Charts

Turn your cruising ground into an old treasure map. Pirate Charts draws a chart
of any area you choose in the style of a pirate's map: parchment, hand-inked
coastlines, calligraphic names, palms and compass roses.
The coastline is real, so your boat shows in the right place on it, and your
guests can follow where you are and where you're going.

**Decorative only. Not for navigation.**

![A pirate chart of Tavernier in Freeboard-SK, with a pirate ship following a route to an X, a kraken, and the pirate compass](docs/screenshots/1_chart.jpg)

## Using it

1. Install **Pirate Charts** from the Signal K App Store. It's enabled
   automatically.
2. Open it from the server's **Webapps** page. You need to sign in as an
   administrator to make charts or change settings; other users can see the
   list.
3. Press **New pirate chart**, give it a name and choose the zoom range. The
   map opens on your boat's position, if the server has one. Then
   pick the area as squares of the grid drawn on the map: click a square to
   add or remove it, or press **Select area** and drag a rectangle to add many
   at once (**Clear all** starts over). The area can be any shape, so you can
   follow a coastline or a chain of islands. Outside your squares there is no
   pirate chart, so your other charts show there. The meter shows how big the
   download is; one chart can use up to 3,000 map tiles, so for a big area
   lower the top zoom, pick fewer squares, or make several charts.
4. Press **Create chart**. The plugin downloads the map data and draws the
   chart, which takes a few minutes on a Raspberry Pi.
5. In Freeboard-SK, open the chart list and switch on your pirate chart.

Each chart in the list has these buttons:

- **Edit** changes its name, zoom range or area: add or remove squares as when
  you made it. Only map data the chart doesn't already have is downloaded, the
  part you had looks the same, and the old chart stays in use until the new
  one is ready. Reload Freeboard-SK to see the new one.
- **Re-roll** redraws it with its palms (on land, close in) and compass roses
  (in open water) in new places, without downloading anything again. Reload
  Freeboard-SK once it's done.
- **Cancel** while it's downloading or drawing, **Retry** if it failed or was
  cancelled, and **Delete**.

Pirate ships and sea monsters aren't painted into the chart. They come from
the fantasy symbols below, so they sit on your real AIS targets and waypoints.

## Pirate Mode widget

In Freeboard-SK, add the **Pirate Mode** widget (press and hold an empty
widget cell, or right-click it, and pick Pirate Mode). One tap shows your
pirate chart (the topmost one in the chart list) and turns **Use Fantasy
Symbols** on; another tap hides your pirate charts and turns the symbols off.
Freeboard-SK only picks up symbol changes when it reloads, so after a tap
that changes the symbols the widget reloads that Freeboard-SK for you, a
moment later (Freeboard-SK 3.6.0-beta.3 or later; on older versions, reload it
yourself). Other screens showing Freeboard-SK still need a reload. Press and hold the widget (or right-click
it) to move or remove it; that never switches Pirate Mode. Changing the symbols needs an administrator
sign-in; other users' taps switch only the chart.

While Pirate Mode is on, a pirate compass rose sits in the bottom-left corner
of the chart and turns with it in head-up mode, with a pirate standing
upright on top. It slides a little while you
pan or zoom and settles back once the chart stops, also while the chart
follows your boat. With Pirate Mode off it stays hidden and costs next to
nothing.
Turn it off with **Pirate compass** on the Configuration page.

## Sea monster

Every half minute to minute and a half, a sea monster surfaces in the open
water of your pirate chart: a sea serpent, a kraken, a whale or a shark rises
with a ripple, swims a short curve and sinks again, upright even when the
chart is turned head-up. It only shows while Pirate Mode is on; with Pirate
Mode off its layer stays hidden and costs nothing. To turn it off for
everyone, switch off **Sea monster** on the web app's **Configuration** page;
to hide it on one screen, switch it off in Freeboard-SK's layer list (it
stays off until Pirate Mode is next switched or the page reloads). It needs a
Freeboard-SK that supports Plotter Extensions map overlays.

## Ship battles

While Pirate Mode is on, every minute or so two ships on your pirate chart fire
at each other: AIS targets, or your own boat. A miss gets a shot back; a hit
burns and smokes for a while.

It's make-believe on real ships, so ships that are aground, not under command,
or on a rescue never take part, nor do distress beacons. Battles stop while a
Signal K alarm is active, and for a while after a distress call or beacon has
been heard. They need the same Freeboard-SK as the sea monster. To turn battles
off for everyone, switch off **Ship battles** on the web app's **Configuration**
page. Battles and sea monsters share one layer in Freeboard-SK's layer list, so
hiding it there hides both.

## Fantasy symbols (optional)

Pirate Charts can also make Freeboard-SK's markers piratey. They are off until
you turn on **Use Fantasy Symbols**, either with the Pirate Mode widget or at
the top of the web app's **Configuration** page (open Pirate Charts from the
Webapps page and press **Configuration**). Every symbol is selected to start
with, so turning it on gives you the full pirate set. The switch turns them all
off (or back on) at once, keeping each symbol's own setting. Below it the page
shows each
symbol at the size Freeboard-SK draws it, with its own switch, and **Select
all** / **Clear all** for each group. The **i** button under a symbol opens a
**Scale** slider: 50 is the normal size, 100 doubles it, 0 halves it. Below it,
**Also replaces** lets you use the symbol in place of other Freeboard-SK markers
too: type a marker id (the box suggests them, e.g. `real-port` for AIS port-hand
markers, or `anchorage`) and press **Add**. The symbol is drawn there at its own
size. An id can belong to one symbol only, and it wins over the symbol that
normally replaces that marker. Press **Save** when you're done.

- **Fantasy route, waypoint and vessel symbols**: a Blue Peter flag at the start of
  a route, a big red X at the end, a pointing hand along each leg, your own
  boat as the captain's ship, a dagger for plain waypoints and an old anchor
  for anchorages. Pen-stroke arrows show the tidal and ocean currents. It also
  adds pirate symbols (treasure chest, skull and crossbones, sea serpent,
  kraken, shipwreck and more) to Freeboard-SK's waypoint and note icon pickers.
- **AIS targets as pirate ships**: every AIS target becomes a ship chosen
  by its vessel type: sloops, treasure galleons, merchant fluyts, rum barges,
  whalers, navy men-o'-war, oared galleys, and a kraken for "other". Ships with
  no recent report become ghost ships, your buddies fly allied colors, and
  the target you select is seen through a spyglass. Moored targets stay as
  dots.

Things to know:

- These change Freeboard-SK's markers **on every chart and for every user of
  your server**, not just while a pirate chart is showing.
- Reload Freeboard-SK after saving a change.
- If you turn a picker symbol off, waypoints and notes you gave that icon show
  Freeboard-SK's default marker until you turn it back on.
- If another plugin (such as Symbol Manager) also replaces one of these markers,
  Freeboard-SK uses whichever it loads first.

## Notes

- Zooms 5 to 14 are supported. Above the top zoom, your chartplotter enlarges
  the last level.
- Your charts are stored on your Signal K server and work offline once drawn.
- A rendering setting (number of CPU threads to use) is on the same
  Configuration page, below the symbols.

## Data and credits

Map data © [OpenMapTiles](https://www.openmaptiles.org/) ©
[OpenStreetMap contributors](https://www.openstreetmap.org/copyright), served
by [OpenFreeMap](https://openfreemap.org). Fonts: IM FELL by Igino Marini (SIL
Open Font License, see `assets/fonts/OFL.txt`).

## License

Apache-2.0
