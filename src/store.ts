// Chart-set persistence: one directory per chart set under the plugin's data dir.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ChartSet } from './shared/types'

export interface ChartSetPaths {
  dir: string
  json: string
  source: string
  chart: string
  chartTmp: string
}

export class Store {
  private readonly sets = new Map<string, ChartSet>()

  constructor(readonly root: string) {
    mkdirSync(root, { recursive: true })
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const file = join(root, entry.name, 'chartset.json')
      if (!existsSync(file)) continue
      try {
        const cs = JSON.parse(readFileSync(file, 'utf8')) as ChartSet
        this.sets.set(cs.id, cs)
      } catch {
        // A corrupt chartset.json leaves that directory unlisted rather than stopping the plugin.
      }
    }
  }

  paths(id: string): ChartSetPaths {
    const dir = join(this.root, id)
    return {
      dir,
      json: join(dir, 'chartset.json'),
      source: join(dir, 'source.mbtiles'),
      chart: join(dir, 'chart.mbtiles'),
      chartTmp: join(dir, 'chart.mbtiles.tmp')
    }
  }

  /**
   * A tag for the chart now served, new each time it is rendered (its file's
   * time). Read from the file, not the chart set, so it changes at the moment
   * the new chart is swapped in and holds for charts from older versions.
   * None without a readable file: one bad chart must not fail the whole list.
   */
  chartVersion(id: string): string | undefined {
    try {
      return Math.floor(statSync(this.paths(id).chart).mtimeMs).toString(36)
    } catch {
      return undefined
    }
  }

  list(): ChartSet[] {
    return [...this.sets.values()].sort((a, b) => a.created.localeCompare(b.created))
  }

  get(id: string): ChartSet | undefined {
    return this.sets.get(id)
  }

  has(id: string): boolean {
    return this.sets.has(id)
  }

  save(cs: ChartSet): void {
    this.sets.set(cs.id, cs)
    const p = this.paths(cs.id)
    mkdirSync(p.dir, { recursive: true })
    writeFileSync(p.json + '.tmp', JSON.stringify(cs, null, 2))
    renameSync(p.json + '.tmp', p.json)
  }

  remove(id: string): void {
    this.sets.delete(id)
    rmSync(this.paths(id).dir, { recursive: true, force: true })
  }
}

/** "Florida Keys" → "pirate-florida-keys", unique within the store. */
export function chartSetId(name: string, taken: (id: string) => boolean): string {
  const slug = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'chart'
  let id = `pirate-${slug}`
  for (let n = 2; taken(id); n++) id = `pirate-${slug}-${n}`
  return id
}
