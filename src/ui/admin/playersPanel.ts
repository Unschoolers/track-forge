import { button, createUiSurface, element } from '@/ui/dom'
import { createAdminGiftPanel, type GiftRequest } from './adminGiftPanel'
import { decodeGiftOwnership } from './giftOwnership'
import { playerProfile } from './playerProfile'
import { playerTechnicalDetails } from './playerTechnicalDetails'
import type { RaceLookup } from './races/raceEvidence'

type AdminRequest = (body?: Record<string, unknown>) => Promise<unknown>

interface PlayerResultContext {
  details: HTMLElement
  mode: 'name' | 'id'
  value: string
  inspectRaces: ((lookup: RaceLookup) => void) | undefined
  giftRequest: GiftRequest | undefined
  isCurrent: () => boolean
}

function renderPlayerResult(result: unknown, context: PlayerResultContext): void {
  if (!result || typeof result !== 'object') throw new Error('Invalid player response.')
  const data = result as Record<string, unknown>
  if (!data.progress || typeof data.progress !== 'object') throw new Error('Invalid player response.')
  const { details, mode, value, inspectRaces, giftRequest, isCurrent } = context
  const progress = data.progress as Record<string, unknown>
  const name = typeof data.displayName === 'string' ? data.displayName : 'Unnamed player'
  const id = mode === 'id' && typeof data.id === 'string' ? data.id : undefined
  details.append(playerProfile(name, id, progress, playerTechnicalDetails(progress)))
  if (inspectRaces) {
    const lookup: RaceLookup = { mode, value }
    details.prepend(button('Inspect races', 'admin-player-inspect-races', () => inspectRaces(lookup), 'tf-menu-action'))
  }
  if (giftRequest && typeof data.giftRecipientToken === 'string') {
    const recipient = { mode, value, token: data.giftRecipientToken }
    details.append(createAdminGiftPanel(giftRequest, recipient, name, isCurrent, decodeGiftOwnership(progress)))
  }
}

export function createPlayersPanel(request: AdminRequest, isCurrent: () => boolean, inspectRaces?: (lookup: RaceLookup) => void, giftRequest?: GiftRequest): HTMLElement {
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
    details.hidden = true
    details.replaceChildren()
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
      renderPlayerResult(result, { details, mode: mode.value === 'id' ? 'id' : 'name', value, inspectRaces, giftRequest, isCurrent })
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
