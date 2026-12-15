import { CloudHttpError } from '@/application/progression/cloudHttp'
import type { Friend, FriendAction } from '@/domain/progression/friends'
import { normalizeDisplayName } from '@/domain/track/trackCreator'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { createSocialIcon, createSocialMoreIcon } from '@/ui/components/socialIcon'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame, setModalTitle } from './modalFrame'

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
  return days === 0 ? 'Active today' : days === 1 ? 'Active yesterday' : `Active ${days} days ago`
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

function friendsView(ui: ReturnType<typeof createFriendsControls>, rows: ReturnType<typeof createFriendsListRenderer>) {
  const { tabs, listView, searchView, input, status, add, refresh } = ui
  let tab: 'friends' | 'requests' = 'friends'
  let searching = false
  let items: readonly Friend[] = []
  function showSearch(show: boolean): void {
    searching = show
    input.value = ''
    add.hidden = refresh.hidden = show
    listView.hidden = show
    searchView.hidden = !show
    status.textContent = ''
    if (show) input.focus()
    else add.focus()
  }
  function select(next: 'friends' | 'requests'): void {
    tab = next
    tabs.friends.setAttribute('aria-pressed', String(next === 'friends'))
    tabs.requests.setAttribute('aria-pressed', String(next === 'requests'))
    tabs.friends.classList.toggle('active', next === 'friends')
    tabs.requests.classList.toggle('active', next === 'requests')
    render()
  }
  function render(): void {
    rows.render(tab, items.filter(friend => tab === 'friends' ? friend.state === 'accepted' : friend.state !== 'accepted'))
    tabs.friends.textContent = `Friends (${items.filter(friend => friend.state === 'accepted').length})`
    const incoming = items.filter(friend => friend.state === 'incoming').length
    tabs.requests.replaceChildren(document.createTextNode('Requests'))
    if (incoming) tabs.requests.append(element('span', 'friends-badge', String(incoming)))
  }
  return { select, showSearch, searching: () => searching, update(next: readonly Friend[]) { items = next; render() } }
}

function setFriendsControls(ui: ReturnType<typeof createFriendsControls>, busy: boolean, found: string | undefined): void {
  const { input, search, request, refresh, add, list, tabs } = ui
  input.disabled = busy
  search.disabled = busy || !normalizeDisplayName(input.value)
  request.hidden = !found
  request.disabled = busy || !found
  refresh.disabled = add.disabled = busy
  tabs.friends.disabled = tabs.requests.disabled = busy
  for (const action of list.querySelectorAll<HTMLButtonElement>('button')) action.disabled = busy
}

export function createFriendsModal(access: FriendsAccess, close: () => void) {
  const frame = createModalFrame('Friends', '', () => view.searching() && !busy ? showSearch(false) : close(), 'friends-modal')
  const abort = new AbortController()
  const alive = () => !abort.signal.aborted && access.current()
  const ui = createFriendsControls(frame, {
    find: () => { void find() }, send: () => { void send() }, refresh: () => { void run(load) },
    add: () => showSearch(true), select: tab => view.select(tab),
  })
  const { form, input, status, list } = ui
  let busy = false
  let found: string | undefined
  const friendRows = createFriendsListRenderer(list, {
    act: (friend, action) => void run(async () => {
      await access.act(friend.id, action, abort.signal)
      if (alive()) await load()
    }),
    canChallenge: () => Boolean(access.challenge),
    challenge: friend => { if (alive() && !busy) access.challenge?.(friend) },
  })
  const view = friendsView(ui, friendRows)
  function showSearch(show: boolean): void {
    found = undefined
    setModalTitle(frame, show ? 'Add a friend' : 'Friends')
    view.showSearch(show)
    controls()
  }
  const controls = () => setFriendsControls(ui, busy, found)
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
      showSearch(false)
      await load()
      if (alive()) view.select('requests')
      if (alive()) status.textContent = 'Friend request sent.'
    })
  }
  async function load(): Promise<void> {
    const items = await access.list(abort.signal)
    if (!alive()) return
    view.update(items)
    status.textContent = ''
  }
  input.addEventListener('input', () => { found = undefined; controls() })
  form.addEventListener('submit', event => { event.preventDefault(); void find() })
  watchFriendActivity(abort.signal, () => { if (!view.searching()) void run(load) })
  void run(load)
  return { element: frame.overlay, dispose: () => abort.abort() }
}

function watchFriendActivity(signal: AbortSignal, refresh: () => void): void {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh()
  }, { signal })
}

function createFriendsControls(frame: ReturnType<typeof createModalFrame>, actions: {
  find: () => void; send: () => void; refresh: () => void; add: () => void
  select: (tab: 'friends' | 'requests') => void
}) {
  const iconButton = (label: string, action: string, icon: 'refresh' | 'add', callback: () => void) => {
    const control = button('', action, callback, 'button friends-icon-button')
    control.setAttribute('aria-label', label)
    control.append(createSocialIcon(icon))
    return control
  }
  const refresh = iconButton('Refresh friends', 'friends-refresh', 'refresh', actions.refresh)
  const add = iconButton('Add a friend', 'friends-add', 'add', actions.add)
  const headerActions = element('div', 'friends-header-actions')
  headerActions.append(refresh, add)
  frame.header.append(headerActions)
  const listView = element('div', 'friends-list-view')
  const group = createUiSurface('div', 'friends-tabs')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', 'Friends view')
  const friends = button('Friends', 'friends-tab-friends', () => actions.select('friends'), 'setup-choice active')
  const requests = button('Requests', 'friends-tab-requests', () => actions.select('requests'), 'setup-choice')
  friends.setAttribute('aria-pressed', 'true')
  requests.setAttribute('aria-pressed', 'false')
  group.append(friends, requests)
  const list = createUiSurface('section', 'friends-list', 'dense')
  list.setAttribute('aria-label', 'Friends and requests')
  listView.append(group, list)
  const searchView = element('div', 'friends-search-view')
  searchView.hidden = true
  const form = element('form', 'name-form friends-search')
  const label = element('label', 'name-label', 'Exact player name')
  const input = element('input', 'name-input')
  input.id = 'friend-search-name'
  input.maxLength = 24
  input.autocomplete = 'off'
  input.placeholder = 'Exact player name'
  label.htmlFor = input.id
  const status = element('p', 'inbox-status', 'Loading friends…')
  status.setAttribute('role', 'status')
  const search = button('Find', 'friends-find', actions.find)
  const request = button('Send friend request', 'friends-request', actions.send, 'button button-primary')
  form.append(label, input, search, request)
  searchView.append(form)
  frame.body.append(listView, searchView, status)
  return { form, input, status, list, search, request, refresh, add, tabs: { friends, requests }, listView, searchView }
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


function createFriendsListRenderer(list: HTMLElement, callbacks: {
  act: (friend: Friend, action: FriendAction) => void
  canChallenge: () => boolean
  challenge: (friend: Friend) => void
}) {
  let expanded: string | undefined
  function renderRow(friend: Friend): HTMLElement {
    const row = createUiSurface('article', 'friends-row', 'dense')
    const main = element('div', 'friends-row-main')
    main.dataset.state = friend.state
    main.append(renderIdentity(friend))
    const actions = element('div', 'friends-row-actions')
    const secondary = element('div', 'friends-secondary')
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
      if (friend.state === 'accepted' && callbacks.canChallenge()) {
        const challenge = button('', `friend-challenge-${friend.id}`, () => callbacks.challenge(friend), 'button friends-challenge')
        challenge.setAttribute('aria-label', `Challenge ${friend.name}`)
        challenge.append(createSocialIcon('challenge'))
        actions.append(challenge)
      }
      secondary.append(button(friend.state === 'outgoing' ? 'Cancel request' : 'Remove friend', `friend-remove-${friend.id}`, () => callbacks.act(friend, 'remove')))
    }
    secondary.append(button('Block player', `friend-block-${friend.id}`, () => callbacks.act(friend, 'block'), 'button button-danger'))
    actions.append(more)
    main.append(actions)
    row.append(main, secondary)
    return row
  }
  function render(tab: 'friends' | 'requests', items: readonly Friend[]): void {
    list.replaceChildren()
    expanded = undefined
    if (tab === 'friends') {
      if (items.length) list.append(...items.map(renderRow))
      else list.append(element('p', 'inbox-description', 'No friends yet. Add a racer to get started.'))
      if (!callbacks.canChallenge() && items.length)
        list.append(element('p', 'modal-subtitle', 'Challenge requires a saved ghost. Choose a track with one to start a challenge.'))
      return
    }
    for (const [state, title] of [['incoming', 'Received'], ['outgoing', 'Sent']] as const) {
      const group = items.filter(friend => friend.state === state)
      list.append(element('h3', 'setup-label', title))
      if (group.length) list.append(...group.map(renderRow))
      else list.append(element('p', 'inbox-description', 'No requests.'))
    }
  }
  return { render }
}
