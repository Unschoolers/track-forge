import { GAME_NAME } from '@/domain/gameBrand'
import { CloudHttpError } from '@/application/progression/cloudHttp'
import type { Friend, FriendAction } from '@/domain/progression/friends'
import { openAddFriendDialog } from './addFriendDialog'
import { createFriendProfileActions } from '@/ui/components/friendProfileActions'
import { setLoadingOverlay } from '@/ui/components/loadingOverlay'
import { createSocialIcon, createSocialMoreIcon } from '@/ui/components/socialIcon'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame } from './modalFrame'

const challengeUnavailableMessages = {
  account: 'Friend challenges are unavailable for your account.',
  track: 'Choose a personal or downloaded track to challenge a friend.',
  ghost: 'Challenge requires your own saved ghost. Finish a race on this track first.',
} as const

interface FriendsAccess {
  list(signal: AbortSignal): Promise<readonly Friend[]>
  find(name: string, signal: AbortSignal): Promise<string>
  request(name: string, signal: AbortSignal): Promise<void>
  act(id: string, action: FriendAction, signal: AbortSignal): Promise<void>
  challenge?(friend: Friend): void
  challengeUnavailableReason?: keyof typeof challengeUnavailableMessages
  current(): boolean
  requests?: true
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
  if (failure.category === 'network' || failure.category === 'timeout') return `Could not reach ${GAME_NAME}. Check your connection and retry.`
  if (failure.category === 'authentication') return 'Sign in again in Profile before using Friends.'
  if (failure.category === 'throttled') return 'Too many requests. Try again later.'
  if (failure.category === 'server') return `Friends service temporarily unavailable (HTTP ${failure.status}). Try again later.`
  if (failure.category === 'conflict') return `Friend request could not be completed (HTTP ${failure.status}). Check your registered name and refresh.`
  return `Friends request failed (HTTP ${failure.status}). Refresh and retry.`
}

function friendsView(ui: ReturnType<typeof createFriendsControls>, rows: ReturnType<typeof createFriendsListRenderer>) {
  const { tabs } = ui
  let tab: 'friends' | 'requests' = 'friends'
  let items: readonly Friend[] = []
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
  return { select, update(next: readonly Friend[]) { items = next; render() } }
}

export function createFriendsModal(access: FriendsAccess, close: () => void) {
  const frame = createModalFrame('Friends', '', close, 'friends-modal')
  const abort = new AbortController()
  const alive = () => !abort.signal.aborted && access.current()
  let busy = false
  let dialog: AbortSignal | undefined
  const ui = createFriendsControls(frame, {
    refresh: () => void run(load), select: tab => view.select(tab),
    add: () => {
      if (busy || !alive() || (dialog && !dialog.aborted)) return
      dialog = openAddFriendDialog(frame.overlay, ui.add, {
        find: access.find, request: access.request, current: alive, parentSignal: abort.signal, failure: friendFailure,
        sent: name => {
          view.select('requests')
          void run(async () => {
            await load()
            if (alive()) status.textContent = `Friend request sent to ${name}.`
          })
        },
      })
    },
  })
  const { status, list } = ui
  const friendRows = createFriendsListRenderer(list, {
    act: (friend, action) => void run(async () => {
      await access.act(friend.id, action, abort.signal)
      if (alive()) await load()
    }),
    canChallenge: () => Boolean(access.challenge),
    challengeUnavailableMessage: access.challengeUnavailableReason
      ? challengeUnavailableMessages[access.challengeUnavailableReason] : 'Challenges are unavailable for the current track or account.',
    challenge: friend => { if (alive() && !busy) access.challenge?.(friend) },
  })
  const view = friendsView(ui, friendRows)
  if (access.requests) view.select('requests')
  function controls() {
    ui.refresh.disabled = ui.add.disabled = busy
    ui.tabs.friends.disabled = ui.tabs.requests.disabled = busy
    for (const action of list.querySelectorAll<HTMLButtonElement>('button')) action.disabled = busy || action.dataset.unavailable === 'true'
  }
  async function run(operation: () => Promise<void>): Promise<void> {
    if (busy || !alive()) return
    busy = true
    controls()
    try { await operation() }
    catch (error) {
      if (alive()) {
        console.error('Friends operation failed', error)
        status.textContent = friendFailure(error, false)
      }
    } finally { busy = false; if (alive()) controls() }
  }
  async function load(): Promise<void> {
    setLoadingOverlay(frame.overlay, 'Loading friends…')
    try {
      const items = await access.list(abort.signal)
      if (!alive()) return
      view.update(items)
      status.textContent = ''
    } finally { setLoadingOverlay(frame.overlay, undefined) }
  }
  watchFriendActivity(abort.signal, () => { if (!dialog || dialog.aborted) void run(load) })
  void run(load)
  return { element: frame.overlay, dispose: () => { abort.abort(); setLoadingOverlay(frame.overlay, undefined) } }
}

function watchFriendActivity(signal: AbortSignal, refresh: () => void): void {
  const onResume = () => {
    if (document.visibilityState === 'visible') refresh()
  }
  document.addEventListener('visibilitychange', onResume, { signal })
  window.addEventListener('trackforge:resume', onResume, { signal })
}

function createFriendsControls(frame: ReturnType<typeof createModalFrame>, actions: {
  refresh: () => void; add: () => void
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
  const status = element('p', 'inbox-status')
  status.setAttribute('role', 'status')
  frame.body.append(listView, status)
  return { status, list, refresh, add, tabs: { friends, requests } }
}

function renderIdentity(friend: Friend, avatar: HTMLElement): HTMLElement {
  const identity = element('div', 'friends-identity')
  avatar.classList.add('friends-avatar')
  const details = element('div', 'friends-details')
  details.append(element('h3', 'inbox-title', friend.name), element('p', 'inbox-description', activity(friend)))
  identity.append(avatar, details)
  return identity
}


function createFriendsListRenderer(list: HTMLElement, callbacks: {
  act: (friend: Friend, action: FriendAction) => void
  canChallenge: () => boolean
  challengeUnavailableMessage: string
  challenge: (friend: Friend) => void
}) {
  let expanded: string | undefined
  let closeProfile = () => {}
  function closeMore() {
    for (const panel of list.querySelectorAll<HTMLElement>('.friends-secondary')) panel.hidden = true
    for (const toggle of list.querySelectorAll<HTMLButtonElement>('.friends-more')) toggle.setAttribute('aria-expanded', 'false')
    expanded = undefined
  }
  function renderRow(friend: Friend): HTMLElement {
    const row = createUiSurface('article', 'friends-row', 'dense')
    const main = element('div', 'friends-row-main')
    main.dataset.state = friend.state
    const profile = createFriendProfileActions(friend, () => {
      closeProfile()
      closeMore()
      closeProfile = profile.close
    })
    main.append(renderIdentity(friend, profile.toggle))
    const actions = element('div', 'friends-row-actions')
    const secondary = element('div', 'friends-secondary')
    secondary.id = `friend-actions-${friend.id}`
    secondary.hidden = expanded !== friend.id
    const more = button('', `friend-more-${friend.id}`, () => {
      const open = secondary.hidden
      closeProfile()
      closeMore()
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
    row.append(main, profile.panel, secondary)
    return row
  }
  function render(tab: 'friends' | 'requests', items: readonly Friend[]): void {
    closeProfile()
    closeProfile = () => {}
    list.replaceChildren()
    expanded = undefined
    renderFriendTab(list, tab, items, renderRow, callbacks)
  }
  return { render }
}


function renderFriendTab(list: HTMLElement, tab: 'friends' | 'requests', items: readonly Friend[], renderRow: (friend: Friend) => HTMLElement, availability: {
  canChallenge(): boolean
  challengeUnavailableMessage: string
}): void {
  if (tab === 'friends') {
    if (items.length) list.append(...items.map(renderRow))
    else list.append(element('p', 'inbox-description', 'No friends yet. Add a racer to get started.'))
    if (!availability.canChallenge() && items.length)
      list.append(element('p', 'modal-subtitle', availability.challengeUnavailableMessage))
    return
  }
  for (const [state, title] of [['incoming', 'Received'], ['outgoing', 'Sent']] as const) {
    const group = items.filter(friend => friend.state === state)
    list.append(element('h3', 'setup-label', title))
    if (group.length) list.append(...group.map(renderRow))
    else list.append(element('p', 'inbox-description', 'No requests.'))
  }
}
