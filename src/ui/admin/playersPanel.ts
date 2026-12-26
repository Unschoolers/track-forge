import type { RecentPlayers } from './recentPlayers'
import { lookupFields, lookupPanel } from './playerLookup'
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

function reopenLookup(fields: ReturnType<typeof lookupFields>, available: () => boolean, load: () => Promise<void>) {
  return (target: RaceLookup) => {
    if (!available()) return
    fields.setLookup(target)
    void load()
  }
}

interface PlayerResultContext {
  actions: HTMLElement
  details: HTMLElement
  mode: 'name' | 'id'
  value: string
  inspectRaces: ((lookup: RaceLookup) => void) | undefined
  recent: RecentPlayers | undefined
  routeRequest: AdminRouteRequest | undefined
  isCurrent: () => boolean
}

function appendSupportPanels(context: PlayerResultContext, data: Record<string, unknown>, name: string, progress: Record<string, unknown>) {
  const { details, mode, value, routeRequest, isCurrent } = context
  if (!routeRequest) return
  if (typeof data.giftRecipientToken === 'string') {
    const recipient = { mode, value, token: data.giftRecipientToken }
    details.append(createAdminGiftPanel(routeRequest, recipient, name, isCurrent, decodeGiftOwnership(progress)))
  }
  if (mode === 'id' && isPlayerId(data.id) && data.id === value) {
    const userId = data.id
    details.append(createRewardProvenancePanel(body => routeRequest('reward-provenance?v=2', body), userId, isCurrent))
  } else if (mode === 'name') {
    details.append(element('p', 'admin-muted', 'Look up the account ID to inspect reward provenance.'))
  }
}

function renderPlayerResult(result: unknown, context: PlayerResultContext): void {
  if (!result || typeof result !== 'object') throw new Error('Invalid player response.')
  const data = result as Record<string, unknown>
  if (!data.progress || typeof data.progress !== 'object') throw new Error('Invalid player response.')
  const { details, mode, value, inspectRaces } = context
  const progress = data.progress as Record<string, unknown>
  const name = typeof data.displayName === 'string' ? data.displayName : 'Unnamed player'
  const id = mode === 'id' && typeof data.id === 'string' ? data.id : undefined
  const profile = playerProfile(name, id, progress, playerTechnicalDetails(progress))
  details.append(profile)
  const lookup: RaceLookup = { mode, value }
  if (inspectRaces) {
    context.actions.append(button('Inspect races', 'admin-player-inspect-races', () => inspectRaces(lookup), 'tf-menu-action'))
  }
  appendSupportPanels(context, data, name, progress)
  const portrait = profile.querySelector<HTMLImageElement>('.admin-driver-avatar img')
  context.recent?.remember(lookup, name, portrait?.getAttribute('src') ?? undefined, id)
}

export function createPlayersPanel(request: AdminRequest, isCurrent: () => boolean, inspectRaces?: (lookup: RaceLookup) => void, routeRequest?: AdminRouteRequest, recent?: RecentPlayers) {
  const root = element('div', 'admin-list')
  const lookup = lookupPanel('player', 'Find a player', 'View a driver’s garage, progress and history.')
  const fields = lookupFields('Lookup by')
  const { field, modes } = fields
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const details = createUiSurface('section', 'admin-player-result', 'dense')
  details.hidden = true
  const submit = button('Look up player', 'admin-player-lookup', () => { void load() }, 'tf-menu-action tf-menu-action--primary')
  const form = element('form', 'admin-player-form')
  form.addEventListener('submit', event => { event.preventDefault(); void load() })
  form.append(modes, field, submit)
  lookup.append(form)
  const actions = element('div', 'admin-player-actions')
  const change = button('New search', 'admin-player-change', showLookup, 'tf-menu-action')
  function showLookup() {
    if (busy) return
    lookup.hidden = false
    details.hidden = true
    details.replaceChildren()
    actions.hidden = true
    status.classList.remove('admin-sr-only')
    status.textContent = ''
    field.value = ''
  }
  actions.hidden = true
  actions.append(change)
  root.append(lookup, status, actions, details)
  let busy = false

  async function load(): Promise<void> {
    const value = field.value.trim()
    if (busy || !isCurrent()) return
    if (!value || value.length > 128) { status.textContent = 'Enter a display name or account ID.'; return }
    busy = true
    submit.disabled = true
    fields.disable(true)
    actions.replaceChildren(change)
    details.hidden = true
    details.replaceChildren()
    status.classList.remove('admin-sr-only')
    status.textContent = 'Loading player progress…'
    try {
      const result = await request({ mode: fields.mode, value })
      if (!isCurrent()) return
      renderPlayerResult(result, { details, actions, mode: fields.mode, value, inspectRaces, routeRequest, isCurrent, recent })
      details.hidden = false
      lookup.hidden = true
      actions.hidden = false
      if (root.isConnected) change.focus({ preventScroll: true })
      status.textContent = 'Player progress loaded.'
      status.classList.add('admin-sr-only')
    } catch (error) {
      if (isCurrent()) {
        lookup.hidden = false
        actions.hidden = true
        status.textContent = error instanceof Error ? error.message : 'Player lookup failed.'
      }
    } finally {
      busy = false
      submit.disabled = false
      fields.disable(false)
    }
  }

  return Object.assign(root, { showLookup, openLookup: reopenLookup(fields, () => !busy && isCurrent(), load) })
}
