# Changelog

Release notes for each version are on the
[GitHub Releases page](https://github.com/joelkoz/signalk-pirate-chart/releases).

## 0.15.0

Thanks to [marcelrv](https://github.com/marcelrv) and
[humppafreak](https://github.com/humppafreak) for the new features in this
release.

- **Ship battles.** Every minute or so while Pirate Mode is on, two ships on
  your pirate chart fire at each other: AIS targets, or your own boat. A miss
  gets a shot back; a hit burns and smokes for a while.
- Battles are **on by default**, so you will see them after this update if you
  use Pirate Mode. To turn them off, use the **Ship battles** switch on the
  Configuration page.
- It's make-believe on real ships. Ships that are aground, not under command,
  or on a rescue never take part, and battles stop while a Signal K alarm is
  active and for a while after a distress call or beacon. An alert at the
  `warn` level does not stop them.
- Battles and sea monsters share one layer in Freeboard-SK, so hiding it in the
  layer list hides both.
- **Clearer symbols.** New art for the dragon, whirlpool, cannon, doubloons and
  route start. The route start is now a Blue Peter, the flag flown when about
  to sail, instead of a Jolly Roger.

## 0.14.2

- **Pirate Mode reloads Freeboard-SK for you.** After a tap that switches the
  fantasy symbols, the widget reloads that Freeboard-SK so the new symbols
  show. Other screens still need a reload by hand. Needs Freeboard-SK
  3.6.0-beta.3 or later.

## 0.14.1

- **Re-rolled and edited charts show up after a reload.** Browsers could keep
  showing a chart's old tiles for up to a day after it was redrawn. If a chart
  you already re-rolled still looks old, reload Freeboard-SK after this update.

## 0.14.0

Thanks to [marcelrv](https://github.com/marcelrv) and
[humppafreak](https://github.com/humppafreak) for the new features in this
release.

- **Pirate compass.** While Pirate Mode is on, a compass rose topped by a
  pirate sits in the bottom-left corner of Freeboard-SK and turns with the
  chart in head-up mode.
- **Sea monsters.** Every half minute to minute and a half while Pirate Mode is
  on, a sea serpent, kraken, whale or shark surfaces in the open water of your
  pirate chart, swims a little and sinks again.
- Both are on by default, with switches on the Configuration page. They need a
  Freeboard-SK that supports Plotter Extensions map overlays (3.4 or later).
- **More compass roses.** Roses painted into the chart now show at every zoom.
  **Re-roll** your existing charts to get them.
- The map for a new chart opens at your boat's position.

## 0.13.0

- **Also replaces.** The **i** button under each symbol can now add other
  Freeboard-SK markers for it to replace, e.g. the message in a bottle in place
  of AIS port-hand markers.
- **Your ship stays upright.** A mirrored captain's ship is drawn while your
  bow points to the right of the screen, so the ship is never upside down. Needs
  a Freeboard-SK version with SignalK/freeboard-sk#1508; older versions keep
  drawing the original ship.

## 0.12.0

- **New defaults for the fantasy symbols.** Every symbol starts selected and
  **Use Fantasy Symbols** starts off, so turning the switch on (or tapping the
  Pirate Mode widget) gives the full pirate set. Saved settings are kept.
- The current arrows are now last on the Configuration page.

## 0.11.0

- **Current arrows.** Freeboard-SK's tidal and ocean current overlays draw a
  pen-stroke arrow with a trailing ripple. Freeboard-SK still colours each
  arrow by the current's speed. Like the other fantasy symbols, they are off
  until you switch them on in the Configuration page.

## 0.10.0

- **Pirate Mode widget** for Freeboard-SK. One tap shows your pirate chart and
  turns the fantasy symbols on; another tap puts them away. Reload
  Freeboard-SK to see the symbols change.

- **Use Fantasy Symbols** switch at the top of the Configuration page. Turn it
  off to stop serving every fantasy symbol at once; each symbol keeps its own
  setting for when you turn it back on. It starts on, so symbols you already
  switched on stay on.

## 0.9.0

First release. Decorative only: not for navigation.

- **Pirate charts.** Pick an area on a world map as grid squares, any shape, so
  a chart can follow a coastline or a chain of islands. The plugin downloads
  the map data and draws a pirate-style chart (parchment, inked coastlines,
  calligraphic names, palms and compass roses), served to Freeboard-SK as a
  chart. Charts work offline once drawn.
- **Edit, Re-roll, Cancel, Retry and Delete** for each chart. Edit changes the
  name, zoom range or area and downloads only the map data that's new.
- **Fantasy symbols for Freeboard-SK (optional, off by default).** Pirate route
  markers, your boat as the captain's ship, pirate waypoint and note icons, and
  AIS targets as pirate ships chosen by vessel type.
- **Configuration page** in the web app: switch each symbol on or off and set
  its size, and set the number of drawing threads.
