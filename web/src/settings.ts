// Configuration page: every plugin setting, built from the symbol catalog the
// server sends, so a new symbol appears here with no change to this file.
import { FSK_OVERRIDE_GROUPS } from '../../src/shared/fsk-ids'
import {
  MAX_ALIASES,
  MAX_RENDER_WORKERS,
  parseAlias,
  RENDER_WORKERS_TEXT,
  SCALE_DEFAULT,
  SCALE_MAX,
  SCALE_MIN,
  scaleFactor,
  PIRATE_COMPASS_TEXT,
  SEA_MONSTER_TEXT, SHIP_BATTLES_TEXT,
  USE_FANTASY_SYMBOLS_TEXT,
  type PluginSettings,
  type SymbolGroupInfo,
  type SymbolInfo
} from '../../src/shared/settings'
import { getSettings, getSymbolGroups, saveSettings } from './api'

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const px = (n: number): string => `${Math.round(n * 10) / 10}px`

function symbolCell(s: SymbolInfo): string {
  const id = esc(s.id)
  const tip = esc(`${s.name}: ${s.description}${s.replaces ? '' : ' (added to the icon pickers)'}`)
  return `
    <div class="sym" data-id="${id}">
      ${s.replaces ? '' : '<span class="new" title="Not a replacement: added to Freeboard-SK’s icon pickers">new</span>'}
      <div class="sym-art"><img src="${esc(s.url)}" alt="${esc(s.name)}" title="${tip}" /></div>
      <div class="sym-id" title="${tip}">${s.replaces ? esc(s.replaces) : id}</div>
      <div class="sym-ctl">
        <label class="switch" title="Serve this symbol to Freeboard-SK">
          <input type="checkbox" data-on="${id}" aria-label="Serve ${esc(s.name)}" /><span></span>
        </label>
        <button type="button" class="info" data-info="${id}" aria-label="Scale and aliases of ${esc(s.name)}" aria-expanded="false">i</button>
      </div>
      <div class="sym-pop" data-pop="${id}" hidden>
        <label>Scale <output data-out="${id}"></output>
          <input type="range" min="${SCALE_MIN}" max="${SCALE_MAX}" step="1" data-scale="${id}" />
        </label>
        <button type="button" class="link" data-reset="${id}">Reset to ${SCALE_DEFAULT}</button>
        <div class="aliases">
          <span class="alias-title" title="Draw this symbol in place of these Freeboard-SK markers too, at this size and anchor">Also replaces</span>
          <ul data-aliases="${id}"></ul>
          <div class="alias-add">
            <input type="text" list="fsk-ids" data-alias-input="${id}" placeholder="e.g. real-port" aria-label="Alias to add to ${esc(s.name)}" />
            <button type="button" data-alias-add="${id}">Add</button>
          </div>
        </div>
      </div>
    </div>`
}

const groupBox = (g: SymbolGroupInfo): string => `
  <fieldset class="group" data-group="${esc(g.id)}">
    <legend>${esc(g.title)}</legend>
    <p class="hint">${esc(g.description)}</p>
    <div class="group-actions">
      <button type="button" data-all="${esc(g.id)}">Select all</button>
      <button type="button" data-none="${esc(g.id)}">Clear all</button>
      <span class="hint" data-count="${esc(g.id)}"></span>
    </div>
    <div class="sym-grid">${g.symbols.map(symbolCell).join('')}</div>
  </fieldset>`

export async function openSettings(root: HTMLElement, done: () => void): Promise<void> {
  let saved: PluginSettings
  let groups: SymbolGroupInfo[]
  try {
    ;[saved, groups] = await Promise.all([getSettings(), getSymbolGroups()])
  } catch (e) {
    root.innerHTML = `<p class="error">${esc((e as Error).message)}</p><div class="actions"><button id="set-back">Back</button></div>`
    document.getElementById('set-back')!.addEventListener('click', done)
    return
  }
  const draft: PluginSettings = structuredClone(saved)
  const info = new Map(groups.flatMap((g) => g.symbols.map((s) => [s.id, s] as const)))

  root.innerHTML = `
    <article class="card settings">
      <h2>Configuration</h2>
      <p class="hint">Switched-on symbols replace Freeboard-SK’s markers on every chart, for every user of this server.
        Each symbol is shown at the size Freeboard-SK draws it. Use <b>i</b> to make one larger or smaller.
        After saving, reload Freeboard-SK to see the change.</p>
      <fieldset class="group">
        <legend>Fantasy symbols</legend>
        <label class="setting">
          <span class="switch" title="${esc(USE_FANTASY_SYMBOLS_TEXT.title)}">
            <input type="checkbox" id="set-useFantasySymbols" aria-label="${esc(USE_FANTASY_SYMBOLS_TEXT.title)}" /><span></span>
          </span>
          <span><strong>${esc(USE_FANTASY_SYMBOLS_TEXT.title)}</strong><br /><span class="hint">${esc(USE_FANTASY_SYMBOLS_TEXT.description)}</span>
            <br /><span class="hint" id="set-allOff" hidden><b>Off:</b> no symbol below is served, even one that is switched on.</span></span>
        </label>
      </fieldset>
      <div class="sym-groups">${groups.map(groupBox).join('')}</div>
      <datalist id="fsk-ids">${FSK_OVERRIDE_GROUPS.flatMap((g) => g.ids.map((i) => `<option value="fsk:${esc(i)}" label="${esc(g.title)}"></option>`)).join('')}</datalist>
      <fieldset class="group">
        <legend>Sea monster</legend>
        <label class="setting">
          <span class="switch" title="${esc(SEA_MONSTER_TEXT.title)}">
            <input type="checkbox" id="set-seaMonster" aria-label="${esc(SEA_MONSTER_TEXT.title)}" /><span></span>
          </span>
          <span><strong>${esc(SEA_MONSTER_TEXT.title)}</strong><br /><span class="hint">${esc(SEA_MONSTER_TEXT.description)}</span></span>
        </label>
      </fieldset>
      <fieldset class="group">
        <legend>Ship battles</legend>
        <label class="setting">
          <span class="switch" title="${esc(SHIP_BATTLES_TEXT.title)}">
            <input type="checkbox" id="set-shipBattles" aria-label="${esc(SHIP_BATTLES_TEXT.title)}" /><span></span>
          </span>
          <span><strong>${esc(SHIP_BATTLES_TEXT.title)}</strong><br /><span class="hint">${esc(SHIP_BATTLES_TEXT.description)}</span></span>
        </label>
      </fieldset>
      <fieldset class="group">
        <legend>Pirate compass</legend>
        <label class="setting">
          <span class="switch" title="${esc(PIRATE_COMPASS_TEXT.title)}">
            <input type="checkbox" id="set-pirateCompass" aria-label="${esc(PIRATE_COMPASS_TEXT.title)}" /><span></span>
          </span>
          <span><strong>${esc(PIRATE_COMPASS_TEXT.title)}</strong><br /><span class="hint">${esc(PIRATE_COMPASS_TEXT.description)}</span></span>
        </label>
      </fieldset>
      <fieldset class="group">
        <legend>Chart drawing</legend>
        <label class="setting">
          <input type="number" id="set-renderWorkers" min="0" max="${MAX_RENDER_WORKERS}" step="1" />
          <span><strong>${esc(RENDER_WORKERS_TEXT.title)}</strong><br /><span class="hint">${esc(RENDER_WORKERS_TEXT.description)}</span></span>
        </label>
      </fieldset>
      <p id="set-msg" class="hint" role="status"></p>
      <div class="actions">
        <button id="set-save" class="primary">Save</button>
        <button id="set-back">Back</button>
      </div>
    </article>`

  // Listeners go on the card, not on root: root is reused by other pages.
  const card = root.querySelector<HTMLElement>('.settings')!
  const q = <T extends Element>(sel: string): T => card.querySelector<T>(sel)!
  const msg = q<HTMLParagraphElement>('#set-msg')
  const workers = q<HTMLInputElement>('#set-renderWorkers')
  const useAll = q<HTMLInputElement>('#set-useFantasySymbols')
  const monster = q<HTMLInputElement>('#set-seaMonster')
  const battles = q<HTMLInputElement>('#set-shipBattles')
  const compass = q<HTMLInputElement>('#set-pirateCompass')
  const showUseAll = (): void => {
    useAll.checked = draft.useFantasySymbols
    q('.sym-groups').classList.toggle('all-off', !draft.useFantasySymbols)
    q<HTMLElement>('#set-allOff').hidden = draft.useFantasySymbols
  }
  const isDirty = (): boolean => JSON.stringify(draft) !== JSON.stringify(saved)
  const note = (text: string, cls = 'hint'): void => {
    msg.className = cls
    msg.textContent = text
  }

  const showSymbol = (id: string): void => {
    const s = draft.symbols[id]
    const i = info.get(id)!
    const f = scaleFactor(s.scale)
    const img = q<HTMLImageElement>(`.sym[data-id="${id}"] img`)
    img.style.width = px(i.width * f)
    img.style.height = px(i.height * f)
    q(`.sym[data-id="${id}"]`).classList.toggle('off', !s.enabled)
    q<HTMLInputElement>(`[data-on="${id}"]`).checked = s.enabled
    q<HTMLInputElement>(`[data-scale="${id}"]`).value = String(s.scale)
    q(`[data-out="${id}"]`).textContent = String(s.scale)
    q(`[data-info="${id}"]`).classList.toggle('changed', s.scale !== SCALE_DEFAULT || s.aliases.length > 0)
    q(`[data-aliases="${id}"]`).innerHTML = s.aliases.length
      ? s.aliases.map((a) => `<li><code>${esc(a)}</code><button type="button" class="link" data-alias-remove="${id}" data-alias="${esc(a)}" aria-label="Remove ${esc(a)}">×</button></li>`).join('')
      : '<li class="hint">none</li>'
  }
  /** Add the alias typed for a symbol, or say why it can't be added. */
  const addAlias = (id: string): void => {
    const input = q<HTMLInputElement>(`[data-alias-input="${id}"]`)
    if (!input.value.trim()) return
    const p = parseAlias(input.value)
    if ('error' in p) return note(p.error, 'error')
    const s = draft.symbols[id]
    if (s.aliases.includes(p.alias)) return note(`${info.get(id)!.name} already has ${p.alias}.`, 'error')
    const other = Object.entries(draft.symbols).find(([, o]) => o.aliases.includes(p.alias))
    if (other) return note(`${p.alias} is already on ${info.get(other[0])?.name ?? other[0]}: remove it there first.`, 'error')
    if (s.aliases.length >= MAX_ALIASES) return note(`A symbol can have at most ${MAX_ALIASES} aliases.`, 'error')
    s.aliases.push(p.alias)
    input.value = ''
    showSymbol(id)
    changed()
  }
  const showCounts = (): void => {
    for (const g of groups) {
      const on = g.symbols.filter((s) => draft.symbols[s.id].enabled).length
      q(`[data-count="${g.id}"]`).textContent = `${on} of ${g.symbols.length} on`
    }
  }
  const changed = (): void => {
    showCounts()
    note(isDirty() ? 'Unsaved changes.' : '')
  }
  const closePops = (except?: string): void => {
    for (const pop of card.querySelectorAll<HTMLElement>('[data-pop]')) {
      if (pop.dataset.pop === except) continue
      pop.hidden = true
      q(`[data-info="${pop.dataset.pop}"]`).setAttribute('aria-expanded', 'false')
    }
  }

  for (const id of info.keys()) showSymbol(id)
  workers.value = String(draft.renderWorkers)
  monster.checked = draft.seaMonster
  battles.checked = draft.shipBattles
  compass.checked = draft.pirateCompass
  showUseAll()
  showCounts()

  card.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement
    if (t.dataset.on) draft.symbols[t.dataset.on].enabled = t.checked
    else if (t.dataset.scale) draft.symbols[t.dataset.scale].scale = Number(t.value)
    else if (t === workers) draft.renderWorkers = Number(workers.value)
    else if (t === monster) draft.seaMonster = monster.checked
    else if (t === battles) draft.shipBattles = battles.checked
    else if (t === compass) draft.pirateCompass = compass.checked
    else if (t === useAll) {
      draft.useFantasySymbols = useAll.checked
      showUseAll()
    } else return
    if (t.dataset.on || t.dataset.scale) showSymbol((t.dataset.on ?? t.dataset.scale)!)
    changed()
  })

  card.addEventListener('click', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('button')
    if (!t) return void (!(e.target as HTMLElement).closest('.sym-pop') && closePops())
    const setGroup = (gid: string, on: boolean): void => {
      for (const s of groups.find((g) => g.id === gid)!.symbols) {
        draft.symbols[s.id].enabled = on
        showSymbol(s.id)
      }
      changed()
    }
    if (t.dataset.aliasAdd) return addAlias(t.dataset.aliasAdd)
    if (t.dataset.aliasRemove) {
      const s = draft.symbols[t.dataset.aliasRemove]
      s.aliases = s.aliases.filter((a) => a !== t.dataset.alias)
      showSymbol(t.dataset.aliasRemove)
      return changed()
    }
    if (t.dataset.info) {
      const id = t.dataset.info
      const pop = q<HTMLElement>(`[data-pop="${id}"]`)
      closePops(id)
      pop.hidden = !pop.hidden
      t.setAttribute('aria-expanded', String(!pop.hidden))
    } else if (t.dataset.reset) {
      draft.symbols[t.dataset.reset].scale = SCALE_DEFAULT
      showSymbol(t.dataset.reset)
      changed()
    } else {
      closePops()
      if (t.dataset.all) setGroup(t.dataset.all, true)
      else if (t.dataset.none) setGroup(t.dataset.none, false)
    }
  })

  card.addEventListener('keydown', (e) => {
    const t = e.target as HTMLInputElement
    if (e.key === 'Enter' && t.dataset.aliasInput) {
      e.preventDefault()
      addAlias(t.dataset.aliasInput)
    }
  })

  q('#set-back').addEventListener('click', () => {
    if (isDirty() && !confirm('Leave without saving your changes?')) return
    done()
  })
  q('#set-save').addEventListener('click', async () => {
    if (!workers.checkValidity()) return note(`${RENDER_WORKERS_TEXT.title} must be a whole number from 0 to ${MAX_RENDER_WORKERS}.`, 'error')
    const symbolsChanged =
      draft.useFantasySymbols !== saved.useFantasySymbols || JSON.stringify(draft.symbols) !== JSON.stringify(saved.symbols)
    note('Saving…')
    try {
      saved = await saveSettings(draft)
      note(symbolsChanged ? 'Saved. Reload Freeboard-SK to see the symbol changes.' : 'Saved.')
    } catch (e) {
      note((e as Error).message, 'error')
    }
  })
}
