// The plugin as the server loads it (the build in plugin/), with a fake app.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

interface Charts {
  listResources: () => Promise<Record<string, { url: string }>>
  getResource: (id: string) => Promise<{ url: string }>
}

test("a chart's tile URL carries a tag that is new when the chart is redrawn", async () => {
  const root = mkdtempSync(join(tmpdir(), 'pirate-plugin-'))
  const dir = join(root, 'chartsets', 'pirate-x')
  mkdirSync(dir, { recursive: true })
  const cs = {
    id: 'pirate-x', name: 'X', minzoom: 9, maxzoom: 13, snapZoom: 11, blocks: [[566, 873]], bounds: [-81, 24, -80, 25], seed: 1,
    source: { provider: 'openfreemap' }, state: 'ready', progress: { done: 1, total: 1 }, error: null, styleVersion: 3, hasChart: true, created: '2026-01-01T00:00:00.000Z'
  }
  writeFileSync(join(dir, 'chartset.json'), JSON.stringify(cs))
  const chart = join(dir, 'chart.mbtiles')
  writeFileSync(chart, '')
  utimesSync(chart, 1000, 1000)

  let charts: Charts | undefined
  const noop = (): void => {}
  const app = {
    debug: noop, error: noop, setPluginStatus: noop, setPluginError: noop, get: noop,
    getDataDirPath: () => root,
    registerResourceProvider: (p: { type: string; methods: Charts }) => { if (p.type === 'charts') charts = p.methods }
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const plugin = require(join(__dirname, '..', '..', 'plugin', 'index.js'))(app)
  try {
    plugin.start({}, noop)
    const url = async (): Promise<string> => (await charts!.listResources())['pirate-x'].url
    const first = await url()
    assert.match(first, /^\/plugins\/signalk-pirate-chart\/charts\/pirate-x\/\{z\}\/\{x\}\/\{y\}\?v=[0-9a-z]+$/)
    assert.equal((await charts!.getResource('pirate-x')).url, first)
    utimesSync(chart, 2000, 2000)
    assert.notEqual(await url(), first)
    // A chart whose file cannot be read is still listed, untagged.
    rmSync(chart)
    assert.match(await url(), /\/\{y\}$/)
  } finally {
    plugin.stop()
    rmSync(root, { recursive: true })
  }
})
