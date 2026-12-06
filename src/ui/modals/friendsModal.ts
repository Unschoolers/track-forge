import { CloudHttpError } from '@/application/progression/cloudHttp'
import type { Friend, FriendAction } from '@/domain/progression/friends'
import { normalizeDisplayName } from '@/domain/track/trackCreator'
import { racerArtwork } from '@/presentation/racerArtwork'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame } from './modalFrame'

interface FriendsAccess {
  list(signal: AbortSignal): Promise<readonly Friend[]>
  find(name: string, signal: AbortSignal): Promise<string>
  request(name: string, signal: AbortSignal): Promise<void>
  act(id: string, action: FriendAction, signal: AbortSignal): Promise<void>
  challenge?(friend: Friend): void
  current(): boolean
}

function activity(friend: Friend): string {
  if (friend.state === 'incoming') return 'Friend request received'
  if (friend.state === 'outgoing') return 'Request pending'
  if (friend.lastActiveDay === undefined) return 'Activity unavailable'
  const days = Math.max(0, Math.floor(Date.now() / 86_400_000) - friend.lastActiveDay)
  return days === 0 ? 'Active today (UTC)' : days === 1 ? 'Active yesterday (UTC)' : 'Active ' + days + ' days ago'
}

function friendFailure(error: unknown, lookup: boolean): string {
  const failure = error instanceof CloudHttpError ? error : error instanceof Error && error.cause instanceof CloudHttpError ? error.cause : undefined
  if (!failure) return 'Unable to complete this action. Reconnect in Profile and retry.'
  if (failure.category === 'not-found' && lookup) return 'Player not found or unavailable. Ask them to confirm their exact registered name in Profile.'
  if (failure.category === 'network' || failure.category === 'timeout') return 'Could not reach Track Forge. Check your connection and retry.'
  if (failure.category === 'authentication') return 'Sign in again in Profile before using Friends.'
  if (failure.category === 'throttled') return 'Too many requests. Try again later.'
  if (failure.category === 'server') return 'Friends service temporarily unavailable (HTTP ' + failure.status + '). Try again later.'
  if (failure.category === 'conflict') return 'Friend request could not be completed (HTTP ' + failure.status + '). Check your registered name and refresh.'
  return 'Friends request failed (HTTP ' + failure.status + '). Refresh and retry.'
}

export function createFriendsModal(access: FriendsAccess, close: () => void) {
  const frame = createModalFrame('Friends', 'Race together, even when apart.', close, 'inbox-modal friends-modal')
  const abort = new AbortController()
  const alive = () => !abort.signal.aborted && access.current()
  const form = element('form', 'name-form')
  const label = element('label', 'name-label', 'FIND A PLAYER')
  const input = element('input', 'name-input')
  input.id = 'friend-search-name'
  input.maxLength = 24
  input.autocomplete = 'off'
  input.placeholder = 'Exact Track Forge player name'
  label.htmlFor = input.id
  const status = element('p', 'inbox-status', 'Loading friends…')
  status.setAttribute('role', 'status')
  const list = createUiSurface('section', 'inbox-list', 'dense')
  list.setAttribute('aria-label', 'Friends and requests')
  let busy = false
  let found: string | undefined
  const search = button('Find player', 'friends-find', () => { void find() })
  const request = button('Send friend request', 'friends-request', () => { void send() }, 'button button-primary')
  const refresh = button('Refresh', 'friends-refresh', () => { void run(load) })
  form.append(label, input, search, request)
  frame.body.append(form, status, list)
  frame.footer.append(refresh)
  function controls(): void {
    input.disabled = busy
    search.disabled = busy || !normalizeDisplayName(input.value)
    request.hidden = !found
    request.disabled = busy || !found
    refresh.disabled = busy
    for (const action of list.querySelectorAll<HTMLButtonElement>('button')) action.disabled = busy
  }
  async function run(operation: () => Promise<void>, lookup = false): Promise<void> {
    if (busy || !alive()) return
    busy = true
    controls()
    try { await operation() }
    catch (error) {
      if (alive()) {
        console.error('Friends operation failed', error)
        status.textContent = friendFailure(error, lookup)
      }
    } finally { busy = false; if (alive()) controls() }
  }
  async function find(): Promise<void> {
    const name = normalizeDisplayName(input.value)
    if (!name) return
    found = undefined
    await run(async () => {
      const result = await access.find(name, abort.signal)
      if (!alive()) return
      found = result
      status.textContent = 'Found ' + result + '. Send a friend request?'
    }, true)
  }
  async function send(): Promise<void> {
    const name = found
    if (!name) return
    await run(async () => {
      await access.request(name, abort.signal)
      if (!alive()) return
      found = undefined
      input.value = ''
      await load()
      if (alive()) status.textContent = 'Friend request sent.'
    })
  }
  function act(friend: Friend, action: FriendAction): void {
    void run(async () => {
      await access.act(friend.id, action, abort.signal)
      if (alive()) await load()
    })
  }
  function renderRow(friend: Friend): HTMLElement {
    const row = createUiSurface('article', 'inbox-row', 'dense')
    const heading = element('h3', 'inbox-title', friend.name)
    if (friend.avatar) {
      const image = element('img')
      image.src = racerArtwork(friend.avatar.car, friend.avatar.rarity)
      image.alt = ''
      image.width = image.height = 44
      image.loading = 'lazy'
      heading.prepend(image)
    } else {
      const initial = element('span', 'inbox-unread', friend.name.charAt(0).toUpperCase())
      initial.setAttribute('aria-hidden', 'true')
      heading.prepend(initial)
    }
    row.append(heading, element('p', 'inbox-description', activity(friend)))
    const actions = element('div', 'inbox-actions')
    if (friend.state === 'incoming') {
      actions.append(button('Accept', 'friend-accept-' + friend.id, () => act(friend, 'accept'), 'button button-primary'),
        button('Decline', 'friend-decline-' + friend.id, () => act(friend, 'decline')))
    } else {
      if (friend.state === 'accepted' && access.challenge)
        actions.append(button('Challenge', 'friend-challenge-' + friend.id, () => { if (alive() && !busy) access.challenge?.(friend) }))
      actions.append(button(friend.state === 'outgoing' ? 'Cancel request' : 'Remove', 'friend-remove-' + friend.id, () => act(friend, 'remove')))
    }
    actions.append(button('Block', 'friend-block-' + friend.id, () => act(friend, 'block'), 'button button-danger'))
    row.append(actions)
    return row
  }
  async function load(): Promise<void> {
    const items = await access.list(abort.signal)
    if (!alive()) return
    list.replaceChildren()
    for (const [state, title] of [['incoming', 'Friend requests'], ['accepted', 'My friends'], ['outgoing', 'Sent requests']] as const) {
      const group = items.filter(friend => friend.state === state)
      if (group.length) list.append(element('h3', 'setup-label', title), ...group.map(renderRow))
    }
    status.textContent = items.length ? 'Choose a friend or find a new racer.' : 'No friends yet. Find a player to get started.'
    if (!access.challenge && items.some(friend => friend.state === 'accepted'))
      list.append(element('p', 'modal-subtitle', 'Choose a track with a saved ghost to send a challenge.'))
  }
  input.addEventListener('input', () => { found = undefined; controls() })
  form.addEventListener('submit', event => { event.preventDefault(); void find() })
  controls()
  void run(load)
  return { element: frame.overlay, dispose: () => abort.abort() }
}
