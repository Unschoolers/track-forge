import type { RecentPlayers } from './recentPlayers'
import { lookupFields } from './playerLookup'
import { button, createUiSurface, element } from '@/ui/dom'
import { createAdminGiftPanel } from './adminGiftPanel'
import { createRewardProvenancePanel } from './rewardProvenancePanel'
import { isPlayerId } from '@/domain/progression/playerIdentity'
import { decodeGiftOwnership } from './giftOwnership'
import { playerProfile } from './playerProfile'
import { playerTechnicalDetails } from './playerTechnicalDetails'
import type { RaceLookup } from './races/raceEvidence'

type AdminRequest = (body?: Record<string, unknown>) => Promise<unknown>
type AdminRouteRequest = (route: string, body?: Record<string, unknown>) => Promise<unknown>

function reopenLookup(field: HTMLInputElement, mode: HTMLSelectElement, available: () => boolean, load: () => Promise<void>) {
  return (target: RaceLookup) => {
    if (!available()) return
    mode.value = target.mode
    mode.dispatchEvent(new Event('change'))
    field.value = target.value
    void load()
  }
}

interface PlayerResultContext {
  details: HTMLElement
  mode: 'name' | 'id'
  value: string
  inspectRaces: ((lookup: RaceLookup) => void) | undefined
  recent: RecentPlayers | undefined
  routeRequest: AdminRouteRequest | undefined
  isCurrent: () => boolean
}

function renderPlayerResult(result: unknown, context: PlayerResultContext): void {
  if (!result || typeof result !== 'object') throw new Error('Invalid player response.')
  const data = result as Record<string, unknown>
  if (!data.progress || typeof data.progress !== 'object') throw new Error('Invalid player response.')
  const { details, mode, value, inspectRaces, routeRequest, isCurrent } = context
  const progress = data.progress as Record<string, unknown>
  const name = typeof data.displayName === 'string' ? data.displayName : 'Unnamed player'
  const id = mode === 'id' && typeof data.id === 'string' ? data.id : undefined
  const profile = playerProfile(name, id, progress, playerTechnicalDetails(progress))
  details.append(profile)
  const lookup: RaceLookup = { mode, value }
  if (inspectRaces) {
    details.prepend(button('Inspect races', 'admin-player-inspect-races', () => inspectRaces(lookup), 'tf-menu-action'))
  }
  if (routeRequest && typeof data.giftRecipientToken === 'string') {
    const recipient = { mode, value, token: data.giftRecipientToken }
    details.append(createAdminGiftPanel(routeRequest, recipient, name, isCurrent, decodeGiftOwnership(progress)))
  }
  if (routeRequest && mode === 'id' && isPlayerId(data.id) && data.id === value) {
    const userId = data.id
    details.append(createRewardProvenancePanel(body => routeRequest('reward-provenance?v=2', body), userId, isCurrent))
  } else if (routeRequest && mode === 'name') {
    details.append(element('p', 'admin-muted', 'Look up the account ID to inspect reward provenance.'))
  }
  const portrait = profile.querySelector<HTMLImageElement>('.admin-driver-avatar img')
  context.recent?.remember(lookup, name, portrait?.getAttribute('src') ?? undefined, id)
}

export function createPlayersPanel(request: AdminRequest, isCurrent: () => boolean, inspectRaces?: (lookup: RaceLookup) => void, routeRequest?: AdminRouteRequest, recent?: RecentPlayers) {
  const root = element('div', 'admin-list')
  const lookup = createUiSurface('section', 'admin-case admin-player-lookup', 'dense')
  lookup.setAttribute('aria-label', 'Player lookup')
  const { field, mode } = lookupFields('Lookup by')
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const details = createUiSurface('section', 'admin-player-result', 'dense')
  details.hidden = true
  const submit = button('Look up player', 'admin-player-lookup', () => { void load() }, 'tf-menu-action tf-menu-action--primary')
  const form = element('form', 'admin-player-form')
  form.addEventListener('submit', event => { event.preventDefault(); void load() })
  form.append(mode, field, submit)
  lookup.append(form, element('p', 'admin-muted', 'Exact matches only · Read-only player data'))
  const change = button('Find another player', 'admin-player-change', showLookup, 'tf-menu-action')
  function showLookup() {
    if (busy) return
    lookup.hidden = false
    details.hidden = true
    details.replaceChildren()
    change.hidden = true
    status.classList.remove('admin-sr-only')
    status.textContent = ''
    field.value = ''
  }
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
    status.classList.remove('admin-sr-only')
    status.textContent = 'Loading player progress…'
    try {
      const result = await request({ mode: mode.value, value })
      if (!isCurrent()) return
      renderPlayerResult(result, { details, mode: mode.value === 'id' ? 'id' : 'name', value, inspectRaces, routeRequest, isCurrent, recent })
      details.hidden = false
      lookup.hidden = true
      change.hidden = false
      if (root.isConnected) change.focus({ preventScroll: true })
      status.textContent = 'Player progress loaded.'
      status.classList.add('admin-sr-only')
    } catch (error) {
      if (isCurrent()) {
        lookup.hidden = false
        change.hidden = true
        status.textContent = error instanceof Error ? error.message : 'Player lookup failed.'
      }
    } finally {
      busy = false
      submit.disabled = field.disabled = mode.disabled = false
    }
  }

  return Object.assign(root, { showLookup, openLookup: reopenLookup(field, mode, () => !busy && isCurrent(), load) })
}
