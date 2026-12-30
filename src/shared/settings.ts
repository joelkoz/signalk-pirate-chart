// Plugin settings: the model, defaults and validation shared by the server's
// settings API and the web app's configuration page.

export interface SymbolSetting {
  /** Served to Freeboard-SK. */
  enabled: boolean
  /** Extra size, 0–100: 50 keeps the catalog size, 100 doubles it, 0 halves it. */
  scale: number
  /**
   * Extra `namespace:id` aliases the user gave the symbol, e.g. `fsk:real-port` to
   * draw it in place of that Freeboard-SK marker too, at this symbol's size and anchor.
   */
  aliases: string[]
}

export interface PluginSettings {
  /** Master switch: when false no symbol is served, whatever its own switch says. */
  useFantasySymbols: boolean
  /** Let the sea monster overlay surface in Freeboard-SK. */
  seaMonster: boolean
  /** Let ships on the chart fight now and then (sea monster overlay's layer). */
  shipBattles: boolean
  /** Show the pirate compass rose in Freeboard-SK while Pirate Mode is on. */
  pirateCompass: boolean
  renderWorkers: number
  /** One entry per catalog symbol id. */
  symbols: Record<string, SymbolSetting>
}

export const MAX_RENDER_WORKERS = 16
export const SCALE_MIN = 0
export const SCALE_MAX = 100
export const SCALE_DEFAULT = 50
export const DEFAULT_SYMBOL: Readonly<SymbolSetting> = { enabled: true, scale: SCALE_DEFAULT, aliases: [] }
export const MAX_ALIASES = 20
/** Namespaces a user alias may not use: this plugin's own, and Freeboard-SK's "force the built-in" prefix. */
export const RESERVED_ALIAS_NAMESPACES = ['pirate', 'default'] as const

export const RENDER_WORKERS_TEXT = {
  title: 'Render threads',
  description: 'Worker threads used to draw charts. 0 = automatic (one less than the number of CPU cores, at most 4).'
} as const

export const USE_FANTASY_SYMBOLS_TEXT = {
  title: 'Use Fantasy Symbols',
  description: 'Turn off to stop serving every fantasy symbol at once, keeping each symbol’s own setting for when you turn it back on.'
} as const

export const SEA_MONSTER_TEXT = {
  title: 'Sea monster',
  description: 'Every 30 to 90 seconds a sea serpent, a kraken, a whale or a shark surfaces in the open water of a pirate chart shown in Freeboard-SK. Takes effect without a reload.'
} as const

export const SHIP_BATTLES_TEXT = {
  title: 'Ship battles',
  description: 'Every minute or so two ships on a pirate chart shown in Freeboard-SK fire at each other, AIS targets or your own boat, until one is hit and burns for a while. Make-believe on real ships, so it is off until you turn it on, and it stops while a Signal K alarm is active. Takes effect without a reload.'
} as const

export const PIRATE_COMPASS_TEXT = {
  title: 'Pirate compass',
  description: 'While Pirate Mode is on, a compass rose sits in the bottom-left corner of Freeboard-SK and turns with the chart. Takes effect without a reload.'
} as const

/**
 * The size multiplier for a scale setting. Exponential, so each step looks the
 * same size change: 0 → ½, 50 → 1, 100 → 2.
 */
export const scaleFactor = (scale: number): number => 2 ** ((scale - SCALE_DEFAULT) / (SCALE_MAX - SCALE_DEFAULT))

/** The symbol settings Freeboard-SK is served: none while Use Fantasy Symbols is off. */
export const servedSymbols = (s: PluginSettings): Record<string, SymbolSetting> => (s.useFantasySymbols ? s.symbols : {})

/**
 * Normalise a user-typed alias: trimmed, and a bare id gets the `fsk:` namespace.
 * Returns the alias, or an error message for a malformed one.
 */
export function parseAlias(text: string): { alias: string } | { error: string } {
  const t = text.trim()
  const alias = t.includes(':') ? t : `fsk:${t}`
  const m = /^([a-z][a-z0-9-]*):([A-Za-z0-9][A-Za-z0-9_.-]*)$/.exec(alias)
  if (!m) return { error: `"${t}" is not an alias: use namespace:id, e.g. fsk:real-port` }
  if ((RESERVED_ALIAS_NAMESPACES as readonly string[]).includes(m[1])) return { error: `the "${m[1]}:" namespace is reserved` }
  return { alias }
}

const isAlias = (a: unknown): a is string => {
  if (typeof a !== 'string') return false
  const p = parseAlias(a)
  return 'alias' in p && p.alias === a
}

const isWorkers = (w: unknown): w is number => Number.isInteger(w) && (w as number) >= 0 && (w as number) <= MAX_RENDER_WORKERS
const isScale = (s: unknown): s is number => Number.isInteger(s) && (s as number) >= SCALE_MIN && (s as number) <= SCALE_MAX
const isObject = (o: unknown): o is Record<string, unknown> => typeof o === 'object' && o !== null && !Array.isArray(o)

/**
 * Saved plugin options, with an entry for every symbol id and defaults for
 * anything missing or malformed. Entries for ids no longer in the catalog are dropped.
 * Defaults: every symbol switched on, with Use Fantasy Symbols off, so a new
 * install serves nothing until the master switch (or Pirate Mode) turns it on.
 */
export function settingsFrom(options: unknown, symbolIds: readonly string[]): PluginSettings {
  const o = isObject(options) ? options : {}
  const saved = isObject(o.symbols) ? o.symbols : {}
  const symbols: Record<string, SymbolSetting> = {}
  for (const id of symbolIds) {
    const s = isObject(saved[id]) ? saved[id] : {}
    symbols[id] = {
      enabled: typeof s.enabled === 'boolean' ? s.enabled : DEFAULT_SYMBOL.enabled,
      scale: isScale(s.scale) ? s.scale : DEFAULT_SYMBOL.scale,
      aliases: Array.isArray(s.aliases) ? [...new Set(s.aliases.filter(isAlias))].slice(0, MAX_ALIASES) : []
    }
  }
  return {
    // Off unless saved on. Settings saved by 0.9.0 (symbols, but no master
    // switch) read as on, so those installs keep serving what they chose.
    useFantasySymbols: typeof o.useFantasySymbols === 'boolean' ? o.useFantasySymbols : isObject(o.symbols),
    seaMonster: typeof o.seaMonster === 'boolean' ? o.seaMonster : true,
    // Fake fire on real ships: only for those who ask for it.
    shipBattles: o.shipBattles === true,
    pirateCompass: typeof o.pirateCompass === 'boolean' ? o.pirateCompass : true,
    renderWorkers: isWorkers(o.renderWorkers) ? o.renderWorkers : 0,
    symbols
  }
}

/**
 * Apply a partial update from the settings API: `{useFantasySymbols?, seaMonster?, shipBattles?, pirateCompass?, renderWorkers?, symbols?:
 * {<id>: {enabled?, scale?, aliases?}}}`. `aliases` replaces the whole list; an alias may
 * belong to one symbol only. Unknown top-level keys are ignored; an unknown
 * symbol id, a wrong type or an out-of-range value is an error (returned as a string).
 */
export function mergeSettings(current: PluginSettings, body: unknown): PluginSettings | string {
  if (!isObject(body)) return 'expected a JSON object'
  const next: PluginSettings = { ...current, symbols: { ...current.symbols } }
  if ('useFantasySymbols' in body) {
    if (typeof body.useFantasySymbols !== 'boolean') return 'useFantasySymbols must be true or false'
    next.useFantasySymbols = body.useFantasySymbols
  }
  if ('seaMonster' in body) {
    if (typeof body.seaMonster !== 'boolean') return 'seaMonster must be true or false'
    next.seaMonster = body.seaMonster
  }
  if ('shipBattles' in body) {
    if (typeof body.shipBattles !== 'boolean') return 'shipBattles must be true or false'
    next.shipBattles = body.shipBattles
  }
  if ('pirateCompass' in body) {
    if (typeof body.pirateCompass !== 'boolean') return 'pirateCompass must be true or false'
    next.pirateCompass = body.pirateCompass
  }
  if ('renderWorkers' in body) {
    if (!isWorkers(body.renderWorkers)) return `renderWorkers must be a whole number from 0 to ${MAX_RENDER_WORKERS}`
    next.renderWorkers = body.renderWorkers
  }
  if ('symbols' in body) {
    if (!isObject(body.symbols)) return 'symbols must be an object keyed by symbol id'
    for (const [id, patch] of Object.entries(body.symbols)) {
      if (!(id in current.symbols)) return `unknown symbol "${id}"`
      if (!isObject(patch)) return `symbols.${id} must be an object`
      const s = { ...next.symbols[id] }
      if ('enabled' in patch) {
        if (typeof patch.enabled !== 'boolean') return `symbols.${id}.enabled must be true or false`
        s.enabled = patch.enabled
      }
      if ('scale' in patch) {
        if (!isScale(patch.scale)) return `symbols.${id}.scale must be a whole number from ${SCALE_MIN} to ${SCALE_MAX}`
        s.scale = patch.scale
      }
      if ('aliases' in patch) {
        if (!Array.isArray(patch.aliases)) return `symbols.${id}.aliases must be a list`
        if (patch.aliases.length > MAX_ALIASES) return `symbols.${id} may have at most ${MAX_ALIASES} aliases`
        for (const a of patch.aliases) {
          if (typeof a !== 'string') return `symbols.${id}.aliases must be a list of namespace:id strings`
          const p = parseAlias(a)
          if ('error' in p) return `symbols.${id}: ${p.error}`
          if (p.alias !== a) return `symbols.${id}: "${a}" must be written as ${p.alias}`
        }
        s.aliases = [...new Set(patch.aliases as string[])]
      }
      next.symbols[id] = s
    }
  }
  const owner = new Map<string, string>()
  for (const [id, s] of Object.entries(next.symbols)) {
    for (const a of s.aliases) {
      const other = owner.get(a)
      if (other) return `alias ${a} is on both ${other} and ${id}: an alias can belong to one symbol only`
      owner.set(a, id)
    }
  }
  return next
}

/** A symbol as the configuration page shows it (GET /api/symbols). */
export interface SymbolInfo {
  id: string
  name: string
  description: string
  /** The Freeboard-SK built-in it replaces, or null for a new picker symbol. */
  replaces: string | null
  /** The symbol's art, served whether or not the symbol is enabled. */
  url: string
  /** Size Freeboard-SK draws it at with scale 50, in CSS px. */
  width: number
  height: number
}

export interface SymbolGroupInfo {
  id: string
  title: string
  description: string
  symbols: SymbolInfo[]
}
