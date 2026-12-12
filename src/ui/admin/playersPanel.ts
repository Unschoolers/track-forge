import { button, createUiSurface, element } from '@/ui/dom'
import { playerProfile } from './playerProfile'

type AdminRequest = (body?: Record<string, unknown>) => Promise<unknown>

export function createPlayersPanel(request: AdminRequest, isCurrent: () => boolean): HTMLElement {
  const root = element('div', 'admin-list')
  const lookup = createUiSurface('section', 'admin-case admin-player-lookup', 'dense')
  lookup.setAttribute('aria-label', 'Player lookup')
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
  const details = createUiSurface('section', 'admin-player-result', 'dense')
  details.hidden = true
  const submit = button('Look up player', 'admin-player-lookup', () => { void load() }, 'tf-menu-action tf-menu-action--primary')
  const form = element('form', 'admin-player-form')
  form.addEventListener('submit', event => { event.preventDefault(); void load() })
  form.append(mode, field, submit)
  lookup.append(form, element('p', 'admin-muted', 'Exact matches only · Read-only player data'))
  const change = button('Find another player', 'admin-player-change', () => {
    lookup.hidden = false
    change.hidden = true
    status.classList.remove('admin-sr-only')
    status.textContent = ''
    field.focus()
    field.select()
  }, 'tf-menu-action')
  change.hidden = true
  root.append(lookup, status, change, details)
  let busy = false

  async function load(): Promise<void> {
    const value = field.value.trim()
    if (busy || !isCurrent()) return
    if (!value || value.length > 128) { status.textContent = 'Enter a display name or account ID.'; return }
    busy = true
    submit.disabled = field.disabled = mode.disabled = true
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
      const name = typeof data.displayName === 'string' ? data.displayName : 'Unnamed player'
      const id = mode.value === 'id' && typeof data.id === 'string' ? data.id : undefined
      details.append(playerProfile(name, id, progress, technicalDetails(progress)))
      details.hidden = false
      lookup.hidden = true
      change.hidden = false
      if (root.isConnected) change.focus({ preventScroll: true })
      status.textContent = 'Player progress loaded.'
      status.classList.add('admin-sr-only')
    } catch (error) {
      if (isCurrent()) status.textContent = error instanceof Error ? error.message : 'Player lookup failed.'
    } finally {
      busy = false
      submit.disabled = field.disabled = mode.disabled = false
    }
  }
  return root
}

function technicalDetails(progress: Record<string, unknown>) {
  const record = element('details', 'admin-record')
  record.append(element('summary', '', 'Technical details'))
  for (const [key, label] of [
    ['quests', 'Quest progress'], ['paintGarage', 'Paint garage'], ['ownedOutfits', 'Owned outfits'],
    ['equippedOutfits', 'Equipped outfits'], ['vintageSkin', 'Vintage skin'], ['seasonalProgress', 'Seasonal progress'],
    ['racerCards', 'Racer cards'], ['driverProgress', 'Driver progress'],
  ] as const) appendSection(record, label, progress[key])
  return record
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
    appendProgressivePage(parent, list, value, 'entries', item => {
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
    appendProgressivePage(parent, list, entries, 'fields', ([key, child]) => {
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
  label: 'entries' | 'fields',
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
      const next = button(`Show next ${label} (${values.length - shown} remaining)`, `admin-player-more-${label}`, showNextPage, 'tf-menu-action')
      next.setAttribute('aria-label', `Show next ${label}, ${values.length - shown} remaining`)
      continuation = next
      parent.append(next)
    }
  }
  showNextPage()
}
