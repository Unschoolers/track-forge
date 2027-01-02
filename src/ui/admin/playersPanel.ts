import type { RecentPlayers } from './recentPlayers'
import { lookupFields, lookupPanel } from './playerLookup'
import { button, createUiSurface, element, statusText } from '@/ui/dom'
import { playerSupportActions, type AdminRouteRequest } from './playerSupportActions'
import { playerRecord } from './playerData'
import { playerProfile } from './playerProfile'
import { playerTechnicalDetails } from './playerTechnicalDetails'
import { raceBinding, type RaceLookup } from './races/raceEvidence'

type AdminRequest = (body?: Record<string, unknown>) => Promise<unknown>

interface PlayerResultContext {
  details: HTMLElement
  lookup: RaceLookup
  inspectRaces: ((lookup: RaceLookup) => void) | undefined
  recent: RecentPlayers | undefined
  routeRequest: AdminRouteRequest | undefined
  isCurrent: () => boolean
}

function renderPlayerResult(result: unknown, context: PlayerResultContext): void {
  const data = playerRecord(result)
  const progress = playerRecord(data?.progress)
  if (!data || !progress) throw new Error('Invalid player response.')
  const { details, lookup, inspectRaces, routeRequest, isCurrent, recent } = context
  const name = typeof data.displayName === 'string' ? data.displayName : 'Unnamed player'
  const id = lookup.mode === 'id' && data.id === lookup.value ? lookup.value : undefined
  const binding = raceBinding(data.binding)
  const giftToken = raceBinding(data.giftRecipientToken)
  const selected = { ...lookup, ...(binding ? { binding } : {}) }
  const support = playerSupportActions({ player: { name, progress, lookup: selected, giftToken }, request: routeRequest, current: isCurrent, inspectRaces })
  const profile = playerProfile({ name, id, progress, details: playerTechnicalDetails(progress), support })
  details.append(profile)
  const portrait = profile.querySelector<HTMLImageElement>('.admin-driver-avatar img')
  recent?.remember(selected, name, portrait?.getAttribute('src') ?? undefined, id)
}

export function createPlayersPanel(request: AdminRequest, isCurrent: () => boolean, inspectRaces?: (lookup: RaceLookup) => void, routeRequest?: AdminRouteRequest, recent?: RecentPlayers) {
  const root = element('div', 'admin-list')
  const lookup = lookupPanel('player', 'Find a player', 'View a driver’s garage, progress and history.')
  const fields = lookupFields('Lookup by')
  const { field, modes } = fields
  const status = statusText('admin-status')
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

  async function load(initial?: RaceLookup): Promise<void> {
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
      const selected: RaceLookup = { mode: fields.mode, value, ...(initial?.binding ? { binding: initial.binding } : {}) }
      const result = await request({ ...selected })
      if (!isCurrent()) return
      renderPlayerResult(result, { details, lookup: selected, inspectRaces, routeRequest, isCurrent, recent })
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

  function openLookup(target: RaceLookup) {
    if (busy || !isCurrent()) return
    fields.setLookup(target)
    void load(target)
  }

  return Object.assign(root, { showLookup, openLookup })
}
