import type { Block } from '../../src/shared/grid'
import type { ChartSet } from '../../src/shared/types'
import type { PluginSettings, SymbolGroupInfo } from '../../src/shared/settings'
import type { ShipsAnswer } from '../../src/shared/battle'

const BASE = '/plugins/signalk-pirate-chart/api'

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

async function call<T>(method: string, path: string, body?: unknown, timeoutMs?: number): Promise<T> {
  const res = await fetch(BASE + path, {
    method,
    signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
    credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined
  })
  if (!res.ok) {
    let msg = res.statusText
    try {
      msg = ((await res.json()) as { error?: string }).error ?? msg
    } catch {
      // Not JSON: keep the status text.
    }
    throw new ApiError(msg, res.status)
  }
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T)
}

export const listChartSets = () => call<ChartSet[]>('GET', '/chartsets')
export const createChartSet = (name: string, minzoom: number, maxzoom: number, blocks: Block[]) =>
  call<ChartSet>('POST', '/chartsets', { name, minzoom, maxzoom, blocks })
export const updateChartSet = (id: string, name: string, minzoom: number, maxzoom: number, blocks: Block[]) =>
  call<ChartSet>('PUT', `/chartsets/${encodeURIComponent(id)}`, { name, minzoom, maxzoom, blocks })
export const chartSetAction = (id: string, action: 'reroll' | 'retry' | 'cancel') => call<ChartSet>('POST', `/chartsets/${encodeURIComponent(id)}/${action}`)
export const deleteChartSet = (id: string) => call<void>('DELETE', `/chartsets/${encodeURIComponent(id)}`)
export const getSettings = () => call<PluginSettings>('GET', '/settings')
export const saveSettings = (s: Partial<PluginSettings>) => call<PluginSettings>('PUT', '/settings', s)
export const getSymbolGroups = () => call<SymbolGroupInfo[]>('GET', '/symbols')

/** The boat's position, if the server has one (and lets this user read it). */
export async function vesselPosition(): Promise<{ latitude: number; longitude: number } | undefined> {
  try {
    const res = await fetch('/signalk/v1/api/vessels/self/navigation/position', { credentials: 'same-origin' })
    if (!res.ok) return undefined
    const { value } = (await res.json()) as { value?: { latitude?: unknown; longitude?: unknown } }
    const { latitude, longitude } = value ?? {}
    return Number.isFinite(latitude) && Number.isFinite(longitude) ? { latitude: latitude as number, longitude: longitude as number } : undefined
  } catch {
    return undefined
  }
}

export interface LoginStatus {
  status: 'loggedIn' | 'notLoggedIn'
  userLevel?: string
  authenticationRequired?: boolean
}

export async function loginStatus(): Promise<LoginStatus | undefined> {
  try {
    const res = await fetch('/skServer/loginStatus', { credentials: 'same-origin' })
    return res.ok ? ((await res.json()) as LoginStatus) : undefined
  } catch {
    return undefined
  }
}

/** Which points (lon/lat) the chart shows as open sea at zoom z, with no coast within r world px. */
export const checkWater = (id: string, z: number, r: number, pts: string) =>
  call<{ open: boolean[] }>('GET', `/chartsets/${encodeURIComponent(id)}/water?z=${z}&r=${r}&pts=${encodeURIComponent(pts)}`)

/** How long to wait for the ships, ms: a stalled connection must not leave a battle unwatched. */
const SHIPS_TIMEOUT_MS = 5_000

/** The ships that may take part in a battle inside `[west, south, east, north]`; `ids`, two that are fighting, always count. */
export const listShips = (box: readonly number[], ids: readonly string[] = []) =>
  call<ShipsAnswer>('GET', `/ships?box=${box.map((v) => v.toFixed(6)).join(',')}${ids.length ? `&ids=${encodeURIComponent(ids.join(','))}` : ''}`, undefined, SHIPS_TIMEOUT_MS)
