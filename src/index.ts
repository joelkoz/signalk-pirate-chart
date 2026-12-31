import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Request, Response } from 'express'
import type { Plugin, PluginRouter, ServerAPI } from '@signalk/server-api'
import { JobRunner } from './jobs'
import { MBTiles } from './mbtiles'
import { workerCount } from './render/pool'
import { isValidBlock, isValidZoomRange, MAX_SOURCE_TILES, planFromBlocks, snapZoomFor, type ChartPlan } from './shared/grid'
import { chartResourceName } from './shared/pirate-mode'
import { parseBox } from './shared/battle'
import { shipsIn } from './ships'
import { plotterManifest } from './plotterext'
import { mergeSettings, servedSymbols, settingsFrom, type PluginSettings } from './shared/settings'
import { ATTRIBUTION, type ChartSet, type CreateChartSetRequest } from './shared/types'
import { chartSetId, Store } from './store'
import { answerWater, WaterProbe } from './water'
import { SETTING_IDS, settingIdOf, SYMBOLS } from './symbols/catalog'
import { activeSymbols, findSymbol, listSymbols, scaledSvg, servedAliases, SYMBOL_ROUTE, symbolForFile, symbolGroups, symbolsDir, type SymbolSettings } from './symbols/provider'

const PLUGIN_ID = 'signalk-pirate-chart'
const TILE_ROUTE = `/plugins/${PLUGIN_ID}/charts`
const ART_ROUTE = `/plugins/${PLUGIN_ID}/api/symbols`
const SYMBOL_IDS = SETTING_IDS
const MAX_NAME_LENGTH = 60
const TILE_CACHE_SECONDS = 86400
// eslint-disable-next-line @typescript-eslint/no-require-imports
const VERSION: string = require('../package.json').version
const USER_AGENT = `${PLUGIN_ID}/${VERSION} (+https://github.com/joelkoz/${PLUGIN_ID})`

// app.get routes outlive a plugin stop; the handler checks `served` instead.
type ExpressApp = { get: (path: string, handler: (req: Request, res: Response) => void) => void }
const SYMBOL_CACHE_SECONDS = 86400

module.exports = (app: ServerAPI): Plugin => {
  let store: Store | undefined
  let jobs: JobRunner | undefined
  const openCharts = new Map<string, MBTiles>()
  const waterProbes = new Map<string, WaterProbe>()
  let settings: PluginSettings = settingsFrom({}, SYMBOL_IDS)
  /** The symbol settings Freeboard-SK is served (empty while stopped). */
  let symbols: SymbolSettings = {}
  let symbolRouteRegistered = false
  const startedAt = new Date().toISOString()

  const closeProbe = (id: string): void => {
    waterProbes.get(id)?.close()
    waterProbes.delete(id)
  }

  const closeChart = (id: string): void => {
    openCharts.get(id)?.close()
    openCharts.delete(id)
    closeProbe(id)
  }

  const status = (): void => {
    if (!store) return
    const sets = store.list()
    const ready = sets.filter((s) => s.hasChart).length
    const busy = sets.find((s) => s.state === 'downloading' || s.state === 'rendering')
    const pct = busy && busy.progress.total ? Math.floor((busy.progress.done / busy.progress.total) * 100) : 0
    const busyText = busy ? `; ${busy.state} ${busy.name} ${pct}%` : ''
    app.setPluginStatus(`${ready} chart${ready === 1 ? '' : 's'} ready${busyText}`)
  }

  // The tag makes a re-rolled or edited chart's tiles new to a browser that
  // keeps the old ones for TILE_CACHE_SECONDS; the tile route ignores it.
  const tileUrl = (id: string): string => {
    const v = store?.chartVersion(id)
    return `${TILE_ROUTE}/${id}/{z}/{x}/{y}${v ? `?v=${v}` : ''}`
  }

  const chartResource = (cs: ChartSet): Record<string, unknown> => ({
    identifier: cs.id,
    name: chartResourceName(cs),
    description: 'Decorative pirate-style chart. NOT FOR NAVIGATION.',
    type: 'tilelayer',
    format: 'webp',
    tileSize: 256,
    scale: 250000,
    bounds: cs.bounds,
    minzoom: cs.minzoom,
    maxzoom: cs.maxzoom,
    url: tileUrl(cs.id),
    layers: [],
    attribution: ATTRIBUTION
  })

  const served = (): ChartSet[] => (store ? store.list().filter((cs) => cs.hasChart) : [])

  const registerProvider = (): void => {
    app.registerResourceProvider({
      type: 'charts',
      methods: {
        listResources: async () => Object.fromEntries(served().map((cs) => [cs.id, chartResource(cs)])),
        getResource: async (id: string) => {
          const cs = served().find((c) => c.id === id)
          if (!cs) throw new Error('Chart not found')
          return chartResource(cs)
        },
        setResource: async () => {
          throw new Error('Pirate charts are managed in the Pirate Charts web app')
        },
        deleteResource: async () => {
          throw new Error('Pirate charts are managed in the Pirate Charts web app')
        }
      }
    })
    // The Pirate Mode widget for Freeboard-SK (Plotter Extensions API).
    app.registerResourceProvider({
      type: 'plotterExtensions',
      methods: {
        listResources: async () => (store ? { [PLUGIN_ID]: plotterManifest(VERSION) } : {}),
        getResource: async (id: string) => {
          if (!store || id !== PLUGIN_ID) throw new Error(`No such plotterExtensions resource: ${id}`)
          return plotterManifest(VERSION)
        },
        setResource: async () => {
          throw new Error('The Pirate Charts extension is read-only')
        },
        deleteResource: async () => {
          throw new Error('The Pirate Charts extension is read-only')
        }
      }
    })
  }

  const registerSymbols = (): void => {
    app.registerResourceProvider({
      type: 'symbols',
      methods: {
        listResources: async () => listSymbols(symbols, VERSION, startedAt),
        getResource: async (id: string) => {
          const active = activeSymbols(symbols)
          const def = findSymbol(active, id, servedAliases(symbols, active))
          if (!def) throw new Error(`Symbol ${id} not found`)
          return listSymbols(symbols, VERSION, startedAt)[def.uuid]
        },
        setResource: async () => {
          throw new Error('Pirate Charts symbols are read-only')
        },
        deleteResource: async () => {
          throw new Error('Pirate Charts symbols are read-only')
        }
      }
    })
  }

  const registerSymbolRoute = (): void => {
    if (symbolRouteRegistered) return
    symbolRouteRegistered = true
    ;(app as unknown as ExpressApp).get(`${SYMBOL_ROUTE}/:file`, (req: Request, res: Response) => {
      const def = symbolForFile(activeSymbols(symbols), String(req.params.file))
      if (!def) return void res.sendStatus(404)
      res.set({ 'Content-Type': 'image/svg+xml', 'Cache-Control': `public, max-age=${SYMBOL_CACHE_SECONDS}` })
      res.send(scaledSvg(readFileSync(join(symbolsDir(), `${def.id}.svg`), 'utf8'), symbols[settingIdOf(def)].scale))
    })
  }

  // Applies settings to the running plugin. The symbols provider registers the
  // first time a symbol is enabled; disabling them all later leaves it listing nothing.
  // With Use Fantasy Symbols off, nothing is served whatever the per-symbol switches say.
  const applySettings = (next: PluginSettings): void => {
    settings = next
    symbols = servedSymbols(next)
    jobs?.setWorkers(workerCount(next.renderWorkers))
    if (activeSymbols(symbols).length) {
      registerSymbols()
      registerSymbolRoute()
    }
  }

  const notRunning = (res: Response): boolean => {
    if (store && jobs) return false
    res.status(503).json({ error: 'The Pirate Charts plugin is not running' })
    return true
  }

  const parseCreate = (body: unknown): CreateChartSetRequest | string => {
    const b = body as Partial<CreateChartSetRequest> | undefined
    const name = typeof b?.name === 'string' ? b.name.trim() : ''
    if (!name || name.length > MAX_NAME_LENGTH) return `name is required (at most ${MAX_NAME_LENGTH} characters)`
    const minzoom = Number(b?.minzoom)
    const maxzoom = Number(b?.maxzoom)
    if (!isValidZoomRange(minzoom, maxzoom)) return 'invalid zoom range'
    const blocks: unknown = b?.blocks
    // Every block needs at least one source tile, so more blocks than that is always over budget.
    if (!Array.isArray(blocks) || !blocks.length || blocks.length > MAX_SOURCE_TILES) return 'choose at least one block'
    const sz = snapZoomFor(minzoom, maxzoom)
    if (!blocks.every((bl) => isValidBlock(bl, sz))) return `blocks must be [x, y] tiles at zoom ${sz}`
    return { name, minzoom, maxzoom, blocks: blocks.map(([x, y]) => [x, y]) }
  }

  const BUSY = ['queued', 'downloading', 'rendering']

  /** A validated create/edit body and its plan, or an error message. */
  const parsePlan = (body: unknown): { req: CreateChartSetRequest; plan: ChartPlan } | string => {
    const req = parseCreate(body)
    if (typeof req === 'string') return req
    const plan = planFromBlocks(req.blocks, req.minzoom, req.maxzoom)
    if (!plan.withinBudget) return `${plan.sourceTotal} source tiles is over the limit`
    return { req, plan }
  }

  const plugin: Plugin = {
    id: PLUGIN_ID,
    name: 'Pirate Charts',
    description: 'Decorative pirate-style charts of any area, served as Signal K charts. Not for navigation.',

    // Settings live on the web app's Configuration page; Plugin Config only says
    // so. A Plugin Config save keeps them: the admin UI resubmits the saved
    // configuration, extra keys included.
    schema: () => ({
      type: 'object',
      description: 'Pirate Charts is configured in its web app: open Pirate Charts from the Webapps page and press Configuration.',
      properties: {}
    }),

    start: (options: object) => {
      const initial = settingsFrom(options, SYMBOL_IDS)
      store = new Store(join(app.getDataDirPath(), 'chartsets'))
      jobs = new JobRunner(store, {
        userAgent: USER_AGENT,
        workers: workerCount(initial.renderWorkers),
        log: (m) => app.debug(m),
        onChange: status,
        releaseChart: closeChart
      })
      registerProvider()
      applySettings(initial)
      // Resume anything interrupted by a restart.
      for (const cs of store.list()) if (['queued', 'downloading', 'rendering'].includes(cs.state)) jobs.enqueue(cs.id)
      status()
    },

    stop: () => {
      symbols = {}
      jobs?.stop()
      for (const id of new Set([...openCharts.keys(), ...waterProbes.keys()])) closeChart(id)
      jobs = undefined
      store = undefined
    },

    registerWithRouter: (router: PluginRouter) => {
      // Reads are open to any signed-in user (so non-admin plotters can load tiles);
      // routes registered directly on the router stay admin-only. Servers older
      // than the access() API keep every route admin-only.
      const read = typeof router.access === 'function' ? router.access('readonly') : router

      read.get('/api/settings', (_req: Request, res: Response) => {
        if (notRunning(res)) return
        res.json(settings)
      })

      read.get('/api/symbols', (_req: Request, res: Response) => {
        res.json(symbolGroups((id) => `${ART_ROUTE}/${id}.svg?v=${encodeURIComponent(VERSION)}`))
      })

      // The art at its catalog size, for the configuration page (enabled or not).
      read.get('/api/symbols/:file', (req: Request, res: Response) => {
        const def = symbolForFile(SYMBOLS, String(req.params.file))
        if (!def) return void res.sendStatus(404)
        res.set({ 'Content-Type': 'image/svg+xml', 'Cache-Control': `public, max-age=${SYMBOL_CACHE_SECONDS}` })
        res.send(readFileSync(join(symbolsDir(), `${def.id}.svg`)))
      })

      // Saves to the plugin's own configuration file and applies the change
      // without a restart.
      router.put('/api/settings', (req: Request, res: Response) => {
        if (notRunning(res)) return
        const next = mergeSettings(settings, req.body)
        if (typeof next === 'string') return void res.status(400).json({ error: next })
        app.savePluginOptions(next, (err) => {
          if (err) return void res.status(500).json({ error: `could not save the settings: ${err.message}` })
          applySettings(next)
          res.json(next)
        })
      })

      read.get('/api/chartsets', (_req: Request, res: Response) => {
        if (notRunning(res)) return
        res.json(store!.list())
      })

      read.get('/api/chartsets/:id', (req: Request, res: Response) => {
        if (notRunning(res)) return
        const cs = store!.get(String(req.params.id))
        if (cs) res.json(cs)
        else res.status(404).json({ error: 'not found' })
      })

      read.get('/charts/:id/:z/:x/:y', (req: Request, res: Response) => {
        if (notRunning(res)) return
        const id = String(req.params.id)
        const cs = store!.get(id)
        const [z, x, y] = [req.params.z, req.params.x, req.params.y].map((v) => parseInt(String(v), 10))
        if (!cs?.hasChart || [z, x, y].some((v) => !Number.isInteger(v))) return void res.sendStatus(404)
        let db = openCharts.get(id)
        if (!db) {
          const file = store!.paths(id).chart
          if (!existsSync(file)) return void res.sendStatus(404)
          db = new MBTiles(file, { readonly: true })
          openCharts.set(id, db)
        }
        const data = db.get(z, x, y)
        if (!data) return void res.sendStatus(404)
        res.set({ 'Content-Type': 'image/webp', 'Cache-Control': `public, max-age=${TILE_CACHE_SECONDS}` })
        res.send(Buffer.from(data))
      })

      // Open-water checks for the sea monster overlay: which of the points
      // (lon,lat;…) the chart shows as open sea at zoom z, with no coastline
      // within r world px. Answered from the cached source tiles only.
      read.get('/api/chartsets/:id/water', (req: Request, res: Response) => {
        if (notRunning(res)) return
        const id = String(req.params.id)
        const cs = store!.get(id)
        // Its source tiles may be changing (an edit); reopen once it is ready.
        if (!cs?.hasChart || cs.state !== 'ready') closeProbe(id)
        const answer = answerWater(cs, req.query, () => {
          let probe = waterProbes.get(id)
          if (!probe && cs) {
            const file = store!.paths(id).source
            if (!existsSync(file)) return undefined
            probe = new WaterProbe(file, cs)
            waterProbes.set(id, probe)
          }
          return probe
        })
        res.status(answer.status).json(answer.body)
      })

      // The ships that may take part in a battle inside `box` (west,south,east,north).
      read.get('/api/ships', (req: Request, res: Response) => {
        if (notRunning(res)) return
        const box = parseBox(req.query.box)
        if (!box) return void res.status(400).json({ error: 'box must be west,south,east,north' })
        // Switched off, no client has any business with it.
        if (!settings.shipBattles) return void res.json({ quiet: true, ships: [] })
        // ids: the two ships of a battle that is on, kept whatever the crowd.
        const ids = typeof req.query.ids === 'string' ? req.query.ids.split(',').slice(0, 2) : []
        res.json(shipsIn(app.getPath('vessels'), app.selfId, box, Date.now(), app.getPath('sar'), ids))
      })

      router.post('/api/chartsets', (req: Request, res: Response) => {
        if (notRunning(res)) return
        const result = parsePlan(req.body)
        if (typeof result === 'string') return void res.status(400).json({ error: result })
        const { req: parsed, plan } = result
        const cs: ChartSet = {
          id: chartSetId(parsed.name, (id) => store!.has(id)),
          name: parsed.name,
          minzoom: plan.minzoom,
          maxzoom: plan.maxzoom,
          snapZoom: plan.snapZoom,
          blocks: plan.blocks,
          bounds: plan.bounds,
          seed: Math.floor(Math.random() * 0x7fffffff),
          source: { provider: 'openfreemap' },
          state: 'queued',
          progress: { done: 0, total: 0 },
          error: null,
          styleVersion: null,
          hasChart: false,
          created: new Date().toISOString()
        }
        store!.save(cs)
        jobs!.enqueue(cs.id)
        res.status(201).json(cs)
      })

      // Rename, and/or change the area or zoom range. The id and seed stay, so
      // charts in use keep their reference and the unchanged part draws the
      // same; only source tiles the chart doesn't have yet are downloaded.
      router.put('/api/chartsets/:id', (req: Request, res: Response) => {
        if (notRunning(res)) return
        const cs = store!.get(String(req.params.id))
        if (!cs) return void res.status(404).json({ error: 'not found' })
        if (BUSY.includes(cs.state)) return void res.status(409).json({ error: 'cancel the running job before editing this chart' })
        const result = parsePlan(req.body)
        if (typeof result === 'string') return void res.status(400).json({ error: result })
        const { req: parsed, plan } = result
        const sameArea =
          plan.minzoom === cs.minzoom && plan.maxzoom === cs.maxzoom && JSON.stringify(plan.blocks) === JSON.stringify(cs.blocks)
        cs.name = parsed.name
        if (sameArea) {
          store!.save(cs)
          status()
          return void res.json(cs)
        }
        Object.assign(cs, { minzoom: plan.minzoom, maxzoom: plan.maxzoom, snapZoom: plan.snapZoom, blocks: plan.blocks, bounds: plan.bounds })
        store!.save(cs)
        jobs!.enqueue(cs.id)
        res.json(store!.get(cs.id))
      })

      const action = (path: string, fn: (cs: ChartSet) => string | void): void => {
        router.post(`/api/chartsets/:id/${path}`, (req: Request, res: Response) => {
          if (notRunning(res)) return
          const cs = store!.get(String(req.params.id))
          if (!cs) return void res.status(404).json({ error: 'not found' })
          const err = fn(cs)
          if (err) return void res.status(409).json({ error: err })
          res.json(store!.get(cs.id))
        })
      }

      action('reroll', (cs) => {
        if (cs.state !== 'ready') return 'only a finished chart can be re-rolled'
        cs.seed = Math.floor(Math.random() * 0x7fffffff)
        store!.save(cs)
        jobs!.enqueue(cs.id)
      })
      action('retry', (cs) => {
        if (cs.state !== 'error' && cs.state !== 'cancelled') return 'only a failed or cancelled chart can be retried'
        jobs!.enqueue(cs.id)
      })
      action('cancel', (cs) => {
        if (!BUSY.includes(cs.state)) return 'nothing to cancel'
        jobs!.cancel(cs.id)
      })

      router.delete('/api/chartsets/:id', (req: Request, res: Response) => {
        if (notRunning(res)) return
        const id = String(req.params.id)
        if (!store!.has(id)) return void res.status(404).json({ error: 'not found' })
        jobs!.cancel(id)
        closeChart(id)
        store!.remove(id)
        status()
        res.sendStatus(204)
      })
    }
  }
  return plugin
}
