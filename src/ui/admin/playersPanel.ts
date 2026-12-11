import { button, createUiSurface, element } from '@/ui/dom'

type AdminRequest = (body?: Record<string, unknown>) => Promise<unknown>

export function createPlayersPanel(request: AdminRequest, isCurrent: () => boolean): HTMLElement {
  const root = element('div', 'admin-list')
  const lookup = createUiSurface('section', 'admin-case', 'dense')
  lookup.append(element('h2', '', 'Player lookup'), element('p', 'admin-muted', 'Look up one player by account ID. Inventory and progression are read-only.'))
  const field = element('input', 'admin-announcement-input')
  field.type = 'text'
  field.autocomplete = 'off'
  field.maxLength = 128
  field.setAttribute('aria-label', 'Player account ID')
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const details = createUiSurface('section', 'admin-case', 'dense')
  details.hidden = true
  const submit = button('Look up player', 'admin-player-lookup', () => { void load() }, 'tf-menu-action tf-menu-action--primary')
  const form = element('form', 'admin-player-form')
  form.addEventListener('submit', event => { event.preventDefault(); void load() })
  form.append(field, submit)
  lookup.append(form, status)
  root.append(lookup, details)
  let busy = false

  async function load(): Promise<void> {
    const id = field.value.trim()
    if (busy || !isCurrent()) return
    if (!id || id.length > 128) { status.textContent = 'Enter a valid player account ID.'; return }
    busy = true
    submit.disabled = true
    details.hidden = true
    details.replaceChildren()
    status.textContent = 'Loading player progress…'
    try {
      const result = await request({ id })
      if (!isCurrent()) return
      if (!result || typeof result !== 'object') throw new Error('Invalid player response.')
      const data = result as Record<string, unknown>
      if (!data.progress || typeof data.progress !== 'object') throw new Error('Invalid player response.')
      const progress = data.progress as Record<string, unknown>
      details.append(element('h2', '', 'Player progress'))
      const summary = element('p', 'admin-muted', 'Account ID: ' + id)
      details.append(summary)
      const pre = element('pre', 'admin-player-data', JSON.stringify(progress, null, 2) ?? '{}')
      pre.setAttribute('aria-label', 'Read-only inventory and player progression data')
      const raw = element('details')
      raw.append(element('summary', '', 'View full progress data'), pre)
      for (const [key, label] of [['ownedOutfits', 'Outfits'], ['racerCards', 'Racer cards'], ['ledger', 'Inventory']] as const) {
        const value = progress[key]
        if (value && typeof value === 'object') details.append(element('p', '', label + ' · ' + Object.keys(value).length + ' entries'))
      }
      details.append(raw)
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
