import { button, createUiSurface, element } from '@/ui/dom'
import { PAINT_COLORS, PAINT_IDS, type PaintColor } from '@/domain/progression/carPaint'

type AdminRequest = (body?: Record<string, unknown>) => Promise<unknown>

export function createPlayersPanel(request: AdminRequest, isCurrent: () => boolean): HTMLElement {
  const root = element('div', 'admin-list')
  const lookup = createUiSurface('section', 'admin-case', 'dense')
  lookup.append(element('h2', '', 'Player lookup'), element('p', 'admin-muted', 'Look up an exact display name or account ID. Inventory and progression are read-only.'))
  const field = element('input', 'admin-announcement-input')
  field.type = 'text'
  field.autocomplete = 'off'
  field.maxLength = 128
  field.placeholder = 'Exact display name'
  field.setAttribute('aria-label', 'Player display name or ID')
  const mode = element('select', 'admin-announcement-input')
  mode.setAttribute('aria-label', 'Lookup by')
  for (const [value, label] of [['name', 'Display name'], ['id', 'Numeric account ID']] as const) {
    const option = element('option', '', label)
    option.value = value
    mode.append(option)
  }
  mode.addEventListener('change', () => {
    field.placeholder = mode.value === 'name' ? 'Exact display name' : 'Numeric account ID'
  })
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const details = createUiSurface('section', 'admin-case', 'dense')
  details.hidden = true
  const submit = button('Look up player', 'admin-player-lookup', () => { void load() }, 'tf-menu-action tf-menu-action--primary')
  const form = element('form', 'admin-player-form')
  form.addEventListener('submit', event => { event.preventDefault(); void load() })
  form.append(mode, field, submit)
  lookup.append(form, status)
  root.append(lookup, details)
  let busy = false

  async function load(): Promise<void> {
    const value = field.value.trim()
    if (busy || !isCurrent()) return
    if (!value || value.length > 128) { status.textContent = 'Enter a display name or account ID.'; return }
    busy = true
    submit.disabled = true
    details.hidden = true
    details.replaceChildren()
    status.textContent = 'Loading player progress…'
    try {
      const result = await request({ mode: mode.value, value })
      if (!isCurrent()) return
      if (!result || typeof result !== 'object') throw new Error('Invalid player response.')
      const data = result as Record<string, unknown>
      if (!data.progress || typeof data.progress !== 'object') throw new Error('Invalid player response.')
      const progress = data.progress as Record<string, unknown>
      details.append(element('h2', '', 'Player progress'))
      const displayName = typeof data.displayName === 'string' ? data.displayName : 'Unnamed player'
      const summary = element('p', 'admin-muted', displayName + (typeof data.id === 'string' ? ' · Account ID: ' + data.id : ''))
      details.append(summary)
      appendInventory(details, progress.inventory)
      for (const [key, label] of [
        ['quests', 'Quest progress'], ['paintGarage', 'Paint garage'], ['ownedOutfits', 'Owned outfits'],
        ['equippedOutfits', 'Equipped outfits'], ['vintageSkin', 'Vintage skin'], ['seasonalProgress', 'Seasonal progress'],
        ['racerCards', 'Racer cards'], ['driverProgress', 'Driver progress'],
      ] as const) appendSection(details, label, progress[key])
      details.hidden = false
      status.textContent = 'Player progress loaded.'
    } catch (error) {
      if (isCurrent()) status.textContent = error instanceof Error ? error.message : 'Player lookup failed.'
    } finally {
      busy = false
      submit.disabled = false
    }
  }
  return root
}

function appendInventory(parent: HTMLElement, value: unknown): void {
  if (!value || typeof value !== 'object') return
  const inventory = value as Record<string, unknown>
  const section = createUiSurface('section', 'admin-case', 'dense')
  section.append(element('h3', '', 'Paint inventory'))
  section.append(element('p', '', 'Total · ' + String(inventory.balance ?? 0) + ' cans'))
  const items = Array.isArray(inventory.items) ? inventory.items : []
  const list = element('ul', 'admin-player-list')
  for (const item of items) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    if (typeof row.color !== 'string' || !PAINT_IDS.includes(row.color as PaintColor) || typeof row.quantity !== 'number' || row.quantity < 1) continue
    list.append(element('li', '', String(row.label ?? PAINT_COLORS[row.color as PaintColor].label) + ' · ' + row.quantity))
  }
  if (!list.childElementCount) list.append(element('li', '', 'No paint cans'))
  section.append(list)
  parent.append(section)
}

function appendSection(parent: HTMLElement, label: string, value: unknown): void {
  if (value === undefined || value === null) return
  const section = createUiSurface('section', 'admin-case', 'dense')
  section.append(element('h3', '', label))
  appendStructuredValue(section, value, 0)
  parent.append(section)
}

function appendStructuredValue(parent: HTMLElement, value: unknown, depth: number): void {
  if (depth >= 4 && value !== null && typeof value === 'object') {
    const expand = button('Show nested details', 'admin-player-expand-nested', () => {
      parent.replaceChildren()
      appendStructuredValue(parent, value, 0)
    }, 'tf-menu-action')
    expand.setAttribute('aria-label', 'Show additional nested player details')
    parent.append(expand)
    return
  }
  if (Array.isArray(value)) {
    const list = element('ul', 'admin-player-list')
    parent.append(list)
    appendProgressivePage(parent, list, value, 'entries', 'admin-player-more-entries', item => {
      const row = element('li')
      appendStructuredValue(row, item, depth + 1)
      return [row]
    })
    if (!value.length) list.append(element('li', 'admin-muted', 'None'))
    return
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
    if (!entries.length) { parent.append(element('p', 'admin-muted', 'None')); return }
    const list = element('dl', 'admin-player-fields')
    parent.append(list)
    appendProgressivePage(parent, list, entries, 'fields', 'admin-player-more-fields', ([key, child]) => {
      const term = element('dt', '', key)
      const item = element('dd')
      appendStructuredValue(item, child, depth + 1)
      return [term, item]
    })
    return
  }
  parent.append(element('span', '', typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : 'Unavailable'))
}

function appendProgressivePage<T>(
  parent: HTMLElement,
  list: HTMLElement,
  values: readonly T[],
  label: string,
  action: string,
  render: (value: T) => HTMLElement[],
): void {
  let shown = 0
  let continuation: HTMLButtonElement | undefined
  const showNextPage = () => {
    const end = Math.min(shown + 100, values.length)
    for (const value of values.slice(shown, end)) list.append(...render(value))
    shown = end
    continuation?.remove()
    continuation = undefined
    if (shown < values.length) {
      const next = button(`Show next ${label} (${values.length - shown} remaining)`, action, showNextPage, 'tf-menu-action')
      next.setAttribute('aria-label', `Show next ${label}, ${values.length - shown} remaining`)
      continuation = next
      parent.append(next)
    }
  }
  showNextPage()
}
