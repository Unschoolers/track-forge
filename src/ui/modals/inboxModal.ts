import { createInboxTypedGifts, type TypedGiftAccess } from './inboxTypedGifts'
import { completeInbox, hasUnclaimedGift } from '@/application/progression/completeInbox'
import type { InboxAction, InboxEvent, InboxMessage, InboxPage } from '@/domain/progression/inbox'
import type { InboxNotificationTarget } from '@/domain/notifications/pushNotificationTap'
import { inboxCursorAfter } from '@/domain/progression/inboxChallengeOrigin'
import { inboxAction } from '@/domain/progression/inbox'
import { PAINT_COLORS, PAINT_IDS, paintOwner, paintRarity, type PaintReward } from '@/domain/progression/carPaint'
import type { LiveChallenge } from '@/domain/progression/liveChallenge'
import type { PaintTransaction } from '@/domain/progression/paintTransaction'
import { createPaintRewardReveal } from '@/ui/components/paintRewardReveal'
import { setLoadingOverlay } from '@/ui/components/loadingOverlay'
import { createRewardStatus } from '@/ui/components/rewardRow'
import { COMMUNITY_REPORT_REASONS, type CommunityReportReason } from '@/domain/community/publicContentPolicy'
import { racerCardRarity } from '@/domain/progression/racerCards'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame } from './modalFrame'
import { createSocialIcon, createSocialMoreIcon } from '@/ui/components/socialIcon'
import { createInboxChallengeReveal } from '@/ui/components/inboxChallengeReveal'

interface InboxAccess {
  notification?: InboxNotificationTarget
  showFriends?: boolean
  typedGifts?: TypedGiftAccess
  list(before: string | undefined, signal: AbortSignal): Promise<InboxPage>
  read(id: string, signal: AbortSignal): Promise<void>
  claim?(id: string, signal: AbortSignal): Promise<PaintTransaction | undefined>
  openChallenge?(id: string, revision: string, signal: AbortSignal): Promise<void>
  blockChallenge?(id: string, signal: AbortSignal): Promise<void>
  reportChallenge?(id: string, reason: CommunityReportReason, signal: AbortSignal): Promise<void>
  resolveFriend?(id: string, action: 'accept' | 'decline' | 'block', signal: AbortSignal): Promise<void>
  current(): boolean
  changed(unread: number): void
  navigate(action: InboxAction): void
}

function mergeReadPage(rows: Map<string, InboxMessage>, page: InboxPage, message: InboxMessage): void {
  if (!page.items.some(item => item.id === message.id)) {
    rows.set(message.id, { ...message, readAt: Date.now() })
    return
  }
  for (const item of page.items) {
    if (rows.has(item.id)) rows.set(item.id, item)
  }
}

function copy(message: InboxMessage): { title: string; description: string; action?: string } {
  const event = message.event
  switch (event.kind) {
    case 'cup-result': return { title: 'Weekly Cup results', description: `You finished #${event.rank} of ${event.entrants} and earned a ${racerCardRarity(event.rank, event.entrants)} racer card.`, action: 'View racer cards' }
    case 'admin-announcement': return { title: event.title, description: event.body, ...(event.challenge ? { action: 'View event' } : {}) }
    case 'friend-request': return { title: `${event.sender} wants to be your friend`, description: 'Become friends to share track challenges.', action: 'View friend request' }
    case 'track-challenge': return { title: `Challenge from ${event.sender}`, description: '', action: 'Open challenge' }
    case 'quest-reward': return { title: 'Quest reward received', description: `${event.paintCans} paint can${event.paintCans === 1 ? '' : 's'} added to your garage.`, action: 'Open Garage' }
  }
}

function eventChallengeDescription(challenge: LiveChallenge): { objective: string; reward: string } {
  const verb = challenge.objective === 'win' ? 'Win' : 'Finish'
  const races = challenge.target + (challenge.target === 1 ? ' race' : ' races')
  const owner = paintOwner(challenge.rewardColor)
  const rarity = paintRarity(owner, challenge.rewardColor)
  const reward = `${owner.charAt(0).toUpperCase() + owner.slice(1)} · ${rarity} · ${PAINT_COLORS[challenge.rewardColor].label} paint`
  return { objective: `${verb} ${races}${challenge.car ? ` using the ${challenge.car} car` : ''}`, reward }
}

function appendEventChallenge(event: InboxEvent, row: HTMLElement): void {
  if (event.kind !== 'admin-announcement' || !event.challenge) return
  const details = eventChallengeDescription(event.challenge)
  const card = createUiSurface('div', 'inbox-event-challenge', 'dense')
  card.append(element('strong', 'inbox-event-kicker', 'Live event challenge'),
    element('p', 'inbox-event-objective', details.objective),
    element('p', 'inbox-event-reward', 'Reward · ' + event.challenge.rewardCount + ' can' +
      (event.challenge.rewardCount === 1 ? '' : 's') + ' · ' + details.reward))
  row.append(card)
}

interface InboxState {
  cursor: string | undefined
  busy: boolean
  unread: number
  filter: 'new' | 'all'
  reveal: HTMLElement | undefined
  dismissChallenge: (() => void) | undefined
}

interface InboxContext {
  access: InboxAccess
  frame: ReturnType<typeof createModalFrame>
  status: HTMLElement
  list: HTMLElement
  abort: AbortController
  rows: Map<string, InboxMessage>
  state: InboxState
  alive: () => boolean
  controls: ReturnType<typeof createInboxControls>
  createMessageRow: (message: InboxMessage) => HTMLElement
}

export function createInboxModal(access: InboxAccess, close: () => void) {
  const state: InboxState = { cursor: undefined, busy: false, unread: 0, filter: 'new', reveal: undefined, dismissChallenge: undefined }
  const frame = createModalFrame('Inbox', '', () => {
    if (state.dismissChallenge) state.dismissChallenge()
    else close()
  }, 'inbox-modal')
  frame.header.querySelector('.modal-subtitle')?.remove()
  if (access.showFriends) {
    const friends = button('', 'inbox-friends', () => access.navigate({ kind: 'view-friends' }), 'button inbox-friends-shortcut')
    friends.append(createSocialIcon('friends'), element('span', undefined, 'Friends'))
    frame.header.append(friends)
  }
  const status = element('p', 'inbox-status')
  status.setAttribute('role', 'status')
  const list = createUiSurface('section', 'inbox-list', 'dense')
  list.setAttribute('aria-label', 'Messages')
  const abort = new AbortController()
  const rows = new Map<string, InboxMessage>()
  const alive = () => !abort.signal.aborted && access.current()
  const controls = createInboxControls(frame, state, status, list, {
    load: before => loadInbox(context, before),
    completeAll: () => completeInboxMessages(context),
    selectFilter: next => selectInboxFilter(context, next),
  })
  const createMessageRow = createInboxMessageRenderer(access, {
    open: (message, navigate) => openInboxMessage(context, message, navigate),
    claim: message => claimInboxGift(context, message),
    resolveFriend: (id, action) => resolveInboxFriend(context, id, action),
    moderate: (id, action, reason) => moderateInboxChallenge(context, id, action, reason),
  })
  const context: InboxContext = { access, frame, status, list, abort, rows, state, alive, controls, createMessageRow }
  if (access.typedGifts) frame.body.prepend(createInboxTypedGifts(access.typedGifts, abort.signal, alive))
  const refresh = () => {
    if (!document.hidden && !state.reveal) void loadInbox(context)
  }
  window.addEventListener('trackforge:notification-refresh', refresh, { signal: abort.signal })
  window.addEventListener('trackforge:resume', refresh, { signal: abort.signal })
  document.addEventListener('visibilitychange', refresh, { signal: abort.signal })
  if (access.notification) void loadNotificationTarget(context, access.notification)
  else void loadInbox(context)
  return { element: frame.overlay, dispose: () => { abort.abort(); setLoadingOverlay(frame.overlay, undefined) } }
}

function createInboxControls(frame: ReturnType<typeof createModalFrame>, state: InboxState, status: HTMLElement, list: HTMLElement, actions: {
  load: (before?: string) => Promise<void>; completeAll: () => Promise<void>; selectFilter: (next: InboxState['filter']) => void
}) {
  const more = button('Load more', 'inbox-more', () => { void actions.load(state.cursor) })
  const retry = button('', 'inbox-refresh', () => { void actions.load(undefined) }, 'button inbox-icon-button tf-menu-icon-action')
  retry.setAttribute('aria-label', 'Refresh inbox')
  retry.append(createSocialIcon('refresh'))
  const headerActions = element('div', 'inbox-header-actions')
  headerActions.append(retry)
  frame.header.append(headerActions)
  const all = button('Read & claim all', 'inbox-read-all', () => { void actions.completeAll() })
  all.setAttribute('aria-label', 'Mark messages read and claim message gifts')
  const filters = createUiSurface('div', 'inbox-filters')
  filters.setAttribute('role', 'group')
  filters.setAttribute('aria-label', 'Filter messages')
  const newMessages = button('Unread & gifts', 'inbox-filter-new', () => actions.selectFilter('new'), 'setup-choice active')
  const allMessages = button('All', 'inbox-filter-all', () => actions.selectFilter('all'), 'setup-choice')
  newMessages.setAttribute('aria-pressed', 'true')
  allMessages.setAttribute('aria-pressed', 'false')
  filters.append(newMessages, allMessages)
  all.disabled = true
  more.hidden = true
  frame.body.append(filters, status, list)
  frame.footer.append(all, more)

  return { more, retry, all, filters, newMessages, allMessages }
}

function createChallengeOpen(message: InboxMessage, sender: string, date: HTMLElement, open: (message: InboxMessage, navigate: boolean) => Promise<void>): HTMLButtonElement {
  const control = button('', `inbox-open-${message.id}`, () => { void open(message, true) }, 'inbox-challenge-open')
  control.setAttribute('aria-label', `Open challenge from ${sender}${message.readAt === null ? ', unread' : ''}`)
  const envelope = element('span', 'inbox-challenge-envelope')
  envelope.dataset.uiSurface = 'artwork'
  envelope.setAttribute('aria-hidden', 'true')
  const copy = element('span', 'inbox-challenge-copy')
  const meta = element('span', 'inbox-challenge-meta')
  meta.append(element('span', 'inbox-challenge-kind', message.readAt === null ? 'New challenge' : 'Challenge'), date)
  copy.append(element('span', 'inbox-challenge-sender', sender), meta)
  const chevron = element('span', 'inbox-challenge-chevron', '›')
  chevron.setAttribute('aria-hidden', 'true')
  control.append(envelope, copy, chevron)
  return control
}

function appendGift(message: InboxMessage, row: HTMLElement, actions: HTMLElement, claim: ((message: InboxMessage) => Promise<void>) | undefined): void {
  const { event } = message
  if (event.kind === 'admin-announcement' && event.sprayCans > 0) {
    const gift = element('div', 'inbox-gift')
    gift.append(createRewardStatus(event.sprayCans, event.claimed ? 'earned' : 'claimable', event.claimed ? 'Gift claimed' : 'Spray cans'))
    row.append(gift)
    if (!event.claimed && claim) {
      const collect = button('Claim gift', `inbox-claim-${message.id}`, () => { void claim(message) }, 'button button-primary')
      collect.setAttribute('aria-label', `Claim ${event.sprayCans} spray cans`)
      actions.append(collect)
    }
  }
}

function createInboxMessageRenderer(access: InboxAccess, callbacks: {
  open: (message: InboxMessage, navigate: boolean) => Promise<void>
  claim: (message: InboxMessage) => Promise<void>
  resolveFriend: (id: string, action: 'accept' | 'decline' | 'block') => Promise<void>
  moderate: (id: string, action: 'block' | 'report', reason?: CommunityReportReason) => Promise<void>
}) {
  const { open, claim, resolveFriend, moderate } = callbacks
  function createMessageRow(message: InboxMessage): HTMLElement {
    const labels = copy(message)
    const row = createUiSurface('article', 'inbox-row', 'dense')
    row.dataset.unread = String(message.readAt === null)
    const date = element('time', 'inbox-date', new Date(message.createdAt).toLocaleDateString(undefined, message.event.kind === 'track-challenge' ? { month: 'short', day: 'numeric' } : undefined))
    date.dateTime = new Date(message.createdAt).toISOString()
    date.title = new Date(message.createdAt).toLocaleString()
    const heading = element('h3', 'inbox-title', labels.title)
    const { event } = message
    if (message.readAt === null) heading.append(element('span', 'inbox-unread', 'New'))
    if (event.kind === 'track-challenge') {
      row.classList.add('inbox-challenge-sealed')
      row.append(createChallengeOpen(message, event.sender, date, open))
      const options = createChallengeOptions(message)
      if (options) row.append(options)
      return row
    }
    row.append(date, heading, element('p', 'inbox-description', labels.description))
    appendEventChallenge(event, row)
    const actions = createMessageActions(message, event, labels.action)
    appendGift(message, row, actions, access.claim ? claim : undefined)
    if (message.readAt === null) actions.append(button('Mark read', `inbox-read-${message.id}`, () => { void open(message, false) }))
    row.append(actions)
    return row
  }

  function createChallengeOptions(message: InboxMessage): HTMLElement | undefined {
    if (message.readAt !== null && !access.blockChallenge && !access.reportChallenge) return
    const details = element('details', 'inbox-challenge-options')
    const summary = element('summary')
    summary.setAttribute('aria-label', 'Message options')
    summary.append(createSocialMoreIcon())
    const menu = createUiSurface('div', 'inbox-challenge-menu', 'dense')
    if (message.readAt === null) menu.append(button('Mark read', `inbox-read-${message.id}`, () => { void open(message, false) }))
    appendSafetyActions(menu, message.id)
    details.append(summary, menu)
    return details
  }

  function createMessageActions(message: InboxMessage, event: InboxMessage['event'], label: string | undefined): HTMLElement {
    const actions = element('div', 'inbox-actions')
    if (label) actions.append(button(label, `inbox-open-${message.id}`, () => { void open(message, true) }))
    if (event.kind === 'friend-request') appendFriendActions(actions, event.relationshipId)
    return actions
  }

  function appendFriendActions(actions: HTMLElement, id: string): void {
    if (!access.resolveFriend) return
    actions.append(
      button('Accept', `inbox-friend-accept-${id}`, () => { void resolveFriend(id, 'accept') }, 'button button-primary'),
      button('Decline', `inbox-friend-decline-${id}`, () => { void resolveFriend(id, 'decline') }),
      button('Block', `inbox-friend-block-${id}`, () => { void resolveFriend(id, 'block') }, 'button button-danger'),
    )
  }

  function appendSafetyActions(actions: HTMLElement, id: string): void {
    if (!access.blockChallenge && !access.reportChallenge) return
    const details = element('div', 'inbox-safety-actions')
    if (access.blockChallenge) details.append(button('Block sender', `inbox-block-${id}`, () => { void moderate(id, 'block') }, 'button button-danger'))
    if (access.reportChallenge) {
      const reasons = element('select', 'name-input')
      reasons.setAttribute('aria-label', 'Report reason')
      for (const [code, label] of COMMUNITY_REPORT_REASONS) {
        const option = element('option', '', label)
        option.value = code
        reasons.append(option)
      }
      details.append(reasons, button('Report sender', `inbox-report-${id}`, () => {
        const reason = COMMUNITY_REPORT_REASONS.find(([code]) => code === reasons.value)?.[0]
        if (reason) void moderate(id, 'report', reason)
      }))
    }
    actions.append(details)
  }

  return createMessageRow
}

function visibleInboxMessages(context: InboxContext): InboxMessage[] {
  const { state, rows } = context
  return [...rows.values()].filter(message => state.filter === 'all' || message.readAt === null || hasUnclaimedGift(message))
}


function selectInboxFilter(context: InboxContext, next: InboxState['filter']): void {
  const { state, alive, controls: { newMessages, allMessages } } = context
  if (state.busy || state.reveal || state.filter === next || !alive()) return
  state.filter = next
  for (const [choice, selected] of [[newMessages, next === 'new'], [allMessages, next === 'all']] as const) {
    choice.classList.toggle('active', selected)
    choice.setAttribute('aria-pressed', String(selected))
  }
  showInboxRows(context)
}


function showInboxRows(context: InboxContext): void {
  const { state, list, status, controls: { newMessages, more }, createMessageRow } = context
  list.replaceChildren()
  const visible = visibleInboxMessages(context)
  for (const message of visible) list.append(createMessageRow(message))
  const count = state.unread >= 8 ? '8+' : String(state.unread)
  newMessages.textContent = `Unread & gifts${state.unread ? ` · ${count}` : ''}`
  newMessages.setAttribute('aria-label', `Unread & gifts${state.unread ? `, ${count} unread` : ''}`)
  status.textContent = inboxStatus(state, visible.length, count)
  more.hidden = !state.cursor || (state.filter === 'new' && state.unread === 0)
  updateInboxControls(context)
}


function inboxStatus(state: InboxState, visibleCount: number, count: string): string {
  if (visibleCount && state.filter === 'new' && state.unread === 0) return 'Unclaimed gifts'
  if (visibleCount) return ''
  if (state.filter === 'all') return 'No messages yet.'
  if (state.unread > 0) return `${count} unread · Load more to see older messages.`
  return 'You’re all caught up.'
}


function updateInboxControls(context: InboxContext): void {
  const { state, rows, list, controls: { retry, more, newMessages, allMessages, all } } = context
  retry.hidden = Boolean(state.reveal)
  retry.disabled = more.disabled = newMessages.disabled = allMessages.disabled = state.busy || Boolean(state.reveal)
  const canComplete = Boolean(state.unread > 0 || state.cursor || [...rows.values()].some(hasUnclaimedGift))
  all.disabled = state.busy || Boolean(state.reveal) || !canComplete
  all.hidden = !canComplete
  for (const action of list.querySelectorAll<HTMLButtonElement>('button')) action.disabled = state.busy || Boolean(state.reveal)
}


function applyInboxPage(context: InboxContext, page: InboxPage, before?: string): void {
  const { state, rows, access } = context
  if (!before) rows.clear()
  for (const message of page.items) rows.set(message.id, message)
  state.cursor = page.nextBefore
  state.unread = page.unread
  access.changed(state.unread)
  showInboxRows(context)
}


function showInboxGiftReceipts(context: InboxContext, receipts: ReadonlyMap<string, PaintTransaction>, missing: boolean): void {
  const { state, alive, status, list, frame, controls: { filters, retry } } = context
  if (!alive()) return
  if (missing) status.textContent += ' · Gift details unavailable. See Garage → Appearance → History.'
  const rewards: PaintReward[] = PAINT_IDS.flatMap(color => {
    let count = 0
    for (const receipt of receipts.values()) count += receipt.delta[color] ?? 0
    return count > 0 ? [{ color, count }] : []
  })
  if (!rewards.length) return
  state.reveal = createPaintRewardReveal(rewards, () => {
    state.reveal?.remove()
    state.reveal = undefined
    filters.hidden = list.hidden = frame.footer.hidden = retry.hidden = status.hidden = false
    updateInboxControls(context)
    retry.focus()
  }, { source: 'Inbox gift' })
  filters.hidden = list.hidden = frame.footer.hidden = retry.hidden = status.hidden = true
  frame.body.append(state.reveal)
  state.reveal.querySelector('button')?.focus()
  updateInboxControls(context)
}


async function resolveInboxFriend(context: InboxContext, id: string, action: 'accept' | 'decline' | 'block'): Promise<void> {
  const { state, alive, access, abort, status } = context
  if (state.busy || !alive() || !access.resolveFriend) return
  state.busy = true
  updateInboxControls(context)
  try {
    await access.resolveFriend(id, action, abort.signal)
    if (!alive()) return
    const page = await access.list(undefined, abort.signal)
    if (!alive()) return
    applyInboxPage(context, page)
  } catch (error) {
    if (alive()) {
      console.error('Friend request resolution failed', error)
      status.textContent = 'Unable to update friend request. Refresh and retry.'
    }
  } finally { state.busy = false; updateInboxControls(context) }
}


async function moderateInboxChallenge(context: InboxContext, id: string, action: 'block' | 'report', reason?: CommunityReportReason): Promise<void> {
  const { state, alive, access, abort, status } = context
  if (state.busy || !alive()) return
  state.busy = true
  updateInboxControls(context)
  try {
    if (action === 'block') {
      if (!access.blockChallenge) throw new Error('Blocking is unavailable.')
      await access.blockChallenge(id, abort.signal)
    } else {
      if (!access.reportChallenge || !reason) throw new Error('Reporting is unavailable.')
      await access.reportChallenge(id, reason, abort.signal)
    }
    if (alive() && action === 'report') status.textContent = 'Report sent.'
  } catch (error) {
    if (alive()) {
      console.error('Challenge safety action failed', error)
      status.textContent = 'Unable to complete safety action. Retry.'
    }
    return
  } finally { state.busy = false; updateInboxControls(context) }
  if (alive() && action === 'block') await loadInbox(context)
}


async function completeInboxMessages(context: InboxContext): Promise<void> {
  const { state, alive, access, abort, status } = context
  if (state.busy || state.reveal || !alive()) return
  state.busy = true
  updateInboxControls(context)
  const receipts = new Map<string, PaintTransaction>()
  let missing = false
  status.textContent = 'Marking messages read and claiming gifts…'
  try {
    await completeInbox({ ...access, current: alive, claimed: transaction => {
      if (transaction) receipts.set(transaction.id, transaction)
      else missing = true
    } }, abort.signal)
    if (!alive()) return
    const page = await access.list(undefined, abort.signal)
    if (!alive()) return
    applyInboxPage(context, page)
    if (page.unread === 0 && (receipts.size || missing)) status.textContent = '0 unread · Gifts collected'
  } catch (error) {
    if (alive()) {
      console.error('Inbox bulk completion failed', error)
      status.textContent = 'Could not finish all messages. Retry Mark all or Refresh.'
    }
  } finally {
    state.busy = false
    updateInboxControls(context)
    showInboxGiftReceipts(context, receipts, missing)
  }
}


async function loadInbox(context: InboxContext, before?: string): Promise<void> {
  const { frame, state, alive, access, abort, status } = context
  if (state.busy || !alive()) return
  state.busy = true
  updateInboxControls(context)
  setLoadingOverlay(frame.overlay, 'Loading messages…')
  try {
    const page = await access.list(before, abort.signal)
    if (!alive()) return
    applyInboxPage(context, page, before)
    // An unread message may sit behind a full page of read history.
    while (state.filter === 'new' && state.unread > 0 && state.cursor && visibleInboxMessages(context).length === 0) {
      const previous = state.cursor
      const older = await access.list(previous, abort.signal)
      if (!alive()) return
      if (older.nextBefore && older.nextBefore >= previous) throw new Error('Inbox pagination did not advance.')
      applyInboxPage(context, older, previous)
    }
  } catch (error) {
    if (alive()) {
      console.error('Inbox read failed', error)
      status.textContent = 'Unable to load messages. Refresh to retry.'
    }
  } finally {
    setLoadingOverlay(frame.overlay, undefined)
    state.busy = false
    updateInboxControls(context)
  }
}


/** Resolve the authenticated inbox item rather than trusting the push payload
 * as a challenge revision or granting access to an arbitrary track. */
async function loadNotificationTarget(context: InboxContext, target: InboxNotificationTarget): Promise<void> {
  await loadInbox(context)
  if (!context.alive()) return
  const message = context.rows.get(target.id) ?? await findOlderNotification(context, target.id)
  if (!context.alive()) return
  if (message?.event.kind === target.kind) await openInboxMessage(context, message, true, true)
  else if (!context.status.textContent?.startsWith('Unable')) context.status.textContent = 'This notification is no longer available.'
}

async function findOlderNotification(context: InboxContext, id: string): Promise<InboxMessage | undefined> {
  const { frame, access, alive, abort, state, rows } = context
  if (!state.cursor || id >= state.cursor) return undefined
  state.busy = true
  updateInboxControls(context)
  setLoadingOverlay(frame.overlay, 'Loading messages…')
  try {
    const page = await access.list(inboxCursorAfter(id), abort.signal)
    if (!alive()) return undefined
    const message = page.items.find(item => item.id === id)
    // Retain the current inbox page/cursor; an old tap must not hide newer messages.
    if (message) rows.set(id, message)
    return message
  } catch {
    if (alive()) console.warn('Notification inbox item unavailable.')
    return undefined
  } finally {
    setLoadingOverlay(frame.overlay, undefined)
    state.busy = false
    updateInboxControls(context)
  }
}

async function openChallengeMessage(context: InboxContext, message: InboxMessage, event: Extract<InboxEvent, { kind: 'track-challenge' }>, direct: boolean): Promise<void> {
  const { access, abort, alive, status } = context
  if (direct && access.openChallenge) {
    status.textContent = 'Opening challenge…'
    try {
      await access.openChallenge(message.id, event.revision, abort.signal)
      return
    } catch {
      if (!alive()) return
      console.warn('Notification challenge could not be opened directly.')
    }
  }
  if (alive()) showInboxChallenge(context, message, event)
  if (direct && alive()) status.textContent = 'Unable to open challenge. Retry.'
}

async function openInboxMessage(context: InboxContext, message: InboxMessage, navigate: boolean, direct = false): Promise<void> {
  const { state, alive, access } = context
  if (state.busy || state.reveal || !alive()) return
  state.busy = true
  updateInboxControls(context)
  try {
    if (message.readAt === null) await acknowledgeInboxMessage(context, message)
    if (!alive()) return
    if (navigate && alive() && message.event.kind === 'track-challenge') {
      await openChallengeMessage(context, message, message.event, direct)
    } else {
      const action = inboxAction(message.event)
      if (navigate && alive() && action) access.navigate(action)
    }
  } catch (error) {
    reportInboxOpenFailure(context, message, navigate, error)
  } finally { state.busy = false; updateInboxControls(context) }
}


function reportInboxOpenFailure({ alive, status }: InboxContext, message: InboxMessage, navigate: boolean, error: unknown): void {
  if (!alive()) return
  console.error('Inbox acknowledgement failed', error)
  status.textContent = navigate && message.event.kind === 'track-challenge' ? 'Unable to open challenge. Retry the message.' : 'Unable to update message. Refresh to retry.'
}

async function acknowledgeInboxMessage(context: InboxContext, message: InboxMessage): Promise<void> {
  const { access, abort, alive, rows, state } = context
  await access.read(message.id, abort.signal)
  if (!alive()) return
  // Refresh the saturated unread count from the server instead of subtracting from 8+.
  const page = await access.list(undefined, abort.signal)
  if (!alive()) return
  mergeReadPage(rows, page, message)
  state.unread = page.unread
  access.changed(state.unread)
  showInboxRows(context)
}

function showInboxChallenge(context: InboxContext, message: InboxMessage, event: Extract<InboxEvent, { kind: 'track-challenge' }>): void {
  const { frame, state, status, abort, access, alive } = context
  const session = new AbortController()
  const { signal } = session
  abort.signal.addEventListener('abort', () => session.abort(), { once: true, signal })
  const hidden = [...frame.body.children, frame.footer].filter((node): node is HTMLElement =>
    node instanceof HTMLElement && node !== status && !node.hidden)
  function dismiss(): void {
    if (signal.aborted) return
    session.abort()
    reveal.dispose()
    reveal.element.remove()
    state.reveal = undefined
    state.dismissChallenge = undefined
    delete frame.overlay.dataset.challengeOpen
    for (const node of hidden) node.hidden = false
    showInboxRows(context)
    const opener = [...context.list.querySelectorAll<HTMLButtonElement>('button')].find(node => node.dataset.action === `inbox-open-${message.id}`)
    const focus = opener ?? context.controls.newMessages
    focus.focus()
  }
  const reveal = createInboxChallengeReveal(event, {
    ...(access.openChallenge ? { race: () => { void raceInboxChallenge(context, message.id, event.revision, signal) } } : {}),
  }, signal)
  state.reveal = reveal.element
  state.dismissChallenge = dismiss
  for (const node of hidden) node.hidden = true
  frame.overlay.dataset.challengeOpen = 'true'
  status.textContent = ''
  frame.body.append(reveal.element)
  frame.body.scrollTop = 0
  reveal.element.querySelector('button')?.focus()
  frame.overlay.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !alive()) return
    event.preventDefault()
    event.stopPropagation()
    dismiss()
  }, { signal })
  window.addEventListener('trackforge:android-back', event => {
    if (!alive()) return
    event.preventDefault()
    event.stopImmediatePropagation()
    dismiss()
  }, { signal, capture: true })
}

async function raceInboxChallenge(context: InboxContext, id: string, revision: string, signal: AbortSignal): Promise<void> {
  const { state, access, alive, status } = context
  if (state.busy || signal.aborted || !alive() || !access.openChallenge) return
  state.busy = true
  const race = state.reveal?.querySelector<HTMLButtonElement>('[data-action="inbox-challenge-race"]')
  if (race) race.disabled = true
  status.textContent = 'Opening challenge…'
  updateInboxControls(context)
  try {
    await access.openChallenge(id, revision, signal)
  } catch (error) {
    if (alive() && !signal.aborted) {
      console.error('Inbox challenge download failed', error)
      status.textContent = 'Unable to open challenge. Retry.'
    }
  } finally {
    state.busy = false
    if (alive()) {
      if (!signal.aborted && race) race.disabled = false
      updateInboxControls(context)
    }
  }
}

async function claimInboxGift(context: InboxContext, message: InboxMessage): Promise<void> {
  const { state, alive, access, abort, status, rows } = context
  if (state.busy || state.reveal || !alive() || !access.claim) return
  state.busy = true
  updateInboxControls(context)
  const receipts = new Map<string, PaintTransaction>()
  let missing = false
  try {
    const transaction = await access.claim(message.id, abort.signal)
    if (!alive()) return
    if (transaction) receipts.set(transaction.id, transaction)
    else missing = true
    await access.read(message.id, abort.signal)
    if (!alive()) return
    if (message.event.kind === 'admin-announcement') rows.set(message.id, { ...message, readAt: message.readAt ?? Date.now(), event: { ...message.event, claimed: true } })
    showInboxRows(context)
    const page = await access.list(undefined, abort.signal)
    if (!alive()) return
    applyInboxPage(context, page)
  } catch (error) {
    if (alive()) {
      console.error('Inbox gift claim failed', error)
      status.textContent = receipts.size || missing
        ? 'Gift collected. Unable to refresh messages. Refresh to retry.'
        : 'Unable to claim gift. Refresh to retry.'
    }
  } finally {
    state.busy = false
    updateInboxControls(context)
    showInboxGiftReceipts(context, receipts, missing)
  }
}

