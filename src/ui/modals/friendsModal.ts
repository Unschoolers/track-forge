import { CloudHttpError } from '@/application/progression/cloudHttp'
import type { Friend, FriendAction } from '@/domain/progression/friends'
import { normalizeDisplayName } from '@/domain/track/trackCreator'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { createSocialMoreIcon } from '@/ui/components/socialIcon'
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
  return days === 0 ? 'Active today (UTC)' : days === 1 ? 'Active yesterday (UTC)' : `Active ${days} days ago`
}

function friendFailure(error: unknown, lookup: boolean): string {
  const failure = error instanceof CloudHttpError ? error : error instanceof Error && error.cause instanceof CloudHttpError ? error.cause : undefined
  if (!failure) return 'Unable to complete this action. Reconnect in Profile and retry.'
  if (failure.category === 'not-found' && lookup) return 'Player not found or unavailable. Ask them to confirm their exact registered name in Profile.'
  if (failure.category === 'network' || failure.category === 'timeout') return 'Could not reach Track Forge. Check your connection and retry.'
  if (failure.category === 'authentication') return 'Sign in again in Profile before using Friends.'
  if (failure.category === 'throttled') return 'Too many requests. Try again later.'
  if (failure.category === 'server') return `Friends service temporarily unavailable (HTTP ${failure.status}). Try again later.`
  if (failure.category === 'conflict') return `Friend request could not be completed (HTTP ${failure.status}). Check your registered name and refresh.`
  return `Friends request failed (HTTP ${failure.status}). Refresh and retry.`
}

export function createFriendsModal(access: FriendsAccess, close: () => void) {
  const frame = createModalFrame('Friends', '', close, 'inbox-modal friends-modal')
  const abort = new AbortController()
  const alive = () => !abort.signal.aborted && access.current()
  const { form, input, status, list, search, request, refresh, summary } = createFriendsControls(frame, {
    find: () => { void find() }, send: () => { void send() }, refresh: () => { void run(load) },
  })
  let busy = false
  let found: string | undefined
  const friendRows = createFriendsListRenderer(list, summary, {
    act,
    canChallenge: () => Boolean(access.challenge),
    challenge: friend => { if (alive() && !busy) access.challenge?.(friend) },
  })
  function controls(): void {
    input.disabled = busy
    search.disabled = busy || !normalizeDisplayName(input.value)
    request.hidden = !found
    request.disabled = busy || !found
    refresh.disabled = busy || Boolean(found)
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
      status.textContent = `Found ${result}. Send a friend request?`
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
  async function load(): Promise<void> {
    const items = await access.list(abort.signal)
    if (!alive()) return
    friendRows.render(items)
    status.textContent = ''
  }
  input.addEventListener('input', () => { found = undefined; controls() })
  form.addEventListener('submit', event => { event.preventDefault(); void find() })
  controls()
  const refreshOnForeground = () => {
    if (document.visibilityState === 'visible' && !found) void run(load)
  }
  document.addEventListener('visibilitychange', refreshOnForeground, { signal: abort.signal })
  void run(load)
  return { element: frame.overlay, dispose: () => abort.abort() }
}

function createFriendsControls(frame: ReturnType<typeof createModalFrame>, actions: { find: () => void; send: () => void; refresh: () => void }) {
  const form = element('form', 'name-form friends-search')
  const label = element('label', 'name-label', 'Add a friend')
  const input = element('input', 'name-input')
  input.id = 'friend-search-name'
  input.maxLength = 24
  input.autocomplete = 'off'
  input.placeholder = 'Exact player name'
  label.htmlFor = input.id
  const status = element('p', 'inbox-status', 'Loading friends…')
  status.setAttribute('role', 'status')
  const list = createUiSurface('section', 'inbox-list', 'dense')
  list.setAttribute('aria-label', 'Friends and requests')
  const search = button('Find', 'friends-find', actions.find)
  const request = button('Send friend request', 'friends-request', actions.send, 'button button-primary')
  const refresh = button('Refresh', 'friends-refresh', actions.refresh)
  const searchRow = element('div', 'friends-search-row')
  searchRow.append(input, search)
  form.append(label, searchRow, request)
  const toolbar = element('div', 'friends-toolbar')
  const summary = element('h3', 'setup-label', 'My friends')
  toolbar.append(summary, refresh)
  frame.body.append(toolbar, list, status)
  frame.footer.append(form)
  return { form, input, status, list, search, request, refresh, summary }
}

function renderIdentity(friend: Friend): HTMLElement {
  const identity = element('div', 'friends-identity')
  const avatar = createRacerPortrait(friend.name, friend.avatar)
  avatar.classList.add('friends-avatar')
  const details = element('div', 'friends-details')
  details.append(element('h3', 'inbox-title', friend.name), element('p', 'inbox-description', activity(friend)))
  identity.append(avatar, details)
  return identity
}


function createFriendsListRenderer(list: HTMLElement, summary: HTMLElement, callbacks: {
  act: (friend: Friend, action: FriendAction) => void
  canChallenge: () => boolean
  challenge: (friend: Friend) => void
}) {
  let expanded: string | undefined
  function renderRow(friend: Friend): HTMLElement {
    const row = createUiSurface('article', 'inbox-row friends-row', 'dense')
    const main = element('div', 'friends-row-main')
    main.append(renderIdentity(friend))
    const actions = element('div', 'inbox-actions friends-row-actions')
    const secondary = element('div', 'inbox-actions friends-secondary')
    secondary.id = `friend-actions-${friend.id}`
    secondary.hidden = expanded !== friend.id
    const more = button('', `friend-more-${friend.id}`, () => {
      const open = secondary.hidden
      for (const panel of list.querySelectorAll<HTMLElement>('.friends-secondary')) panel.hidden = true
      for (const toggle of list.querySelectorAll<HTMLButtonElement>('.friends-more')) toggle.setAttribute('aria-expanded', 'false')
      expanded = open ? friend.id : undefined
      secondary.hidden = !open
      more.setAttribute('aria-expanded', String(open))
    }, 'button friends-more')
    more.setAttribute('aria-label', `More actions for ${friend.name}`)
    more.setAttribute('aria-controls', secondary.id)
    more.setAttribute('aria-expanded', String(!secondary.hidden))
    more.append(createSocialMoreIcon())
    secondary.addEventListener('keydown', event => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      event.preventDefault()
      secondary.hidden = true
      expanded = undefined
      more.setAttribute('aria-expanded', 'false')
      more.focus()
    })
    if (friend.state === 'incoming') {
      actions.append(button('Accept', `friend-accept-${friend.id}`, () => callbacks.act(friend, 'accept'), 'button button-primary'),
        button('Decline', `friend-decline-${friend.id}`, () => callbacks.act(friend, 'decline')))
    } else {
      if (friend.state === 'accepted' && callbacks.canChallenge())
        actions.append(button('Challenge', `friend-challenge-${friend.id}`, () => callbacks.challenge(friend), 'button button-primary'))
      secondary.append(button(friend.state === 'outgoing' ? 'Cancel request' : 'Remove friend', `friend-remove-${friend.id}`, () => callbacks.act(friend, 'remove')))
    }
    secondary.append(button('Block player', `friend-block-${friend.id}`, () => callbacks.act(friend, 'block'), 'button button-danger'))
    actions.append(more)
    main.append(actions)
    row.append(main, secondary)
    return row
  }
  function render(items: readonly Friend[]): void {
    list.replaceChildren()
    expanded = undefined
    const accepted = items.filter(friend => friend.state === 'accepted')
    summary.textContent = `My friends (${accepted.length})`
    if (accepted.length) list.append(...accepted.map(renderRow))
    else list.append(element('p', 'inbox-description', 'No friends yet. Add a racer below.'))
    if (!callbacks.canChallenge() && accepted.length)
      list.append(element('p', 'modal-subtitle', 'Challenge requires a saved ghost. Choose a track with one to start a challenge.'))
    for (const [state, title] of [['incoming', 'Friend requests'], ['outgoing', 'Sent requests']] as const) {
      const group = items.filter(friend => friend.state === state)
      if (group.length) list.append(element('h3', 'setup-label', `${title} (${group.length})`), ...group.map(renderRow))
    }
  }
  return { render }
}
