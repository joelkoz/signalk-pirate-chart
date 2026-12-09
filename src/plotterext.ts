// The plugin's Plotter Extensions manifest: the Pirate Mode widget for
// Freeboard-SK and other hosts, and the pirate compass overlay. The pages are
// part of the web app build, so the server's public web app mount serves them.

export const WIDGET_URL = '/signalk-pirate-chart/pirate-mode.html'
export const COMPASS_RUNTIME_URL = '/signalk-pirate-chart/compass.html'

export function plotterManifest(version: string): Record<string, unknown> {
  return {
    name: 'Pirate Charts',
    description: 'Pirate Mode: one tap shows your pirate chart and turns on the fantasy symbols; another puts it all away. A pirate compass turns with the chart.',
    version,
    apiVersion: '1',
    requires: ['widgets', 'charts'],
    // A host without these still gets the widget; it just has no compass.
    // map: the map.view event lets the compass follow the view between frame requests.
    optional: ['display', 'background.iframe', 'overlays.image', 'map'],
    widgets: [{ id: 'pirate-mode', title: 'Pirate Mode', type: 'iframe', url: WIDGET_URL, size: '1x1' }],
    background: [{ id: 'pirate-compass', title: 'Pirate compass', type: 'iframe', url: COMPASS_RUNTIME_URL }],
    overlays: [
      {
        id: 'pirate-compass',
        title: 'Pirate compass',
        type: 'image',
        runtime: 'pirate-compass',
        // Above routes and waypoints, so they do not cover the rose.
        band: 'aboveResources',
        // Hidden until Pirate Mode is on: the runtime shows and hides it, so
        // with Pirate Mode off the host asks for no frames and keeps no slot.
        visible: false,
        opacity: 1
      }
    ]
  }
}
