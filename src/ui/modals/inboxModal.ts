import { completeInbox, hasUnclaimedGift } from '@/application/progression/completeInbox'
import type { InboxAction, InboxEvent, InboxMessage, InboxPage } from '@/domain/progression/inbox'
import { inboxAction } from '@/domain/progression/inbox'
import { PAINT_COLORS, PAINT_IDS, paintOwner, paintRarity, type PaintReward } from '@/domain/progression/carPaint'
import type { LiveChallenge } from '@/domain/progression/liveChallenge'
import type { PaintTransaction } from '@/domain/progression/paintTransaction'
import { createPaintRewardReveal } from '@/ui/components/paintRewardReveal'
import { createRewardStatus } from '@/ui/components/rewardRow'
import { COMMUNITY_REPORT_REASONS, type CommunityReportReason } from '@/domain/community/publicContentPolicy'
import { formatRaceTime } from '@/ui/format'
import { racerCardRarity } from '@/domain/progression/racerCards'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame } from './modalFrame'

import { createRaceReaction } from '@/ui/components/raceReaction'

interface InboxAccess {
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
    case 'track-challenge': return { title: `${event.sender} challenged you!`, description: `Try to beat my score! · ${event.trackName} · Target ${formatRaceTime(event.targetTime)}`, action: 'Race challenge' }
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

export function createInboxModal(access: InboxAccess, close: () => void) {
  const frame = createModalFrame('Inbox', 'Your race news and rewards', close, 'inbox-modal')
  const status = element('p', 'inbox-status', 'Loading messages…')
  status.setAttribute('role', 'status')
  const list = createUiSurface('section', 'inbox-list', 'dense')
  list.setAttribute('aria-label', 'Messages')
  const abort = new AbortController()
  const rows = new Map<string, InboxMessage>()
  let cursor: string | undefined
  let busy = false
  let unread = 0
  let filter: 'new' | 'all' = 'new'
  let reveal: HTMLElement | undefined
  const alive = () => !abort.signal.aborted && access.current()
  const more = button('Load more', 'inbox-more', () => { void load(cursor) })
  const retry = button('Refresh', 'inbox-refresh', () => { void load(undefined) })
  const all = button('Mark all as read and claim gifts', 'inbox-read-all', () => { void completeAll() })
  const filters = element('div', 'inbox-filters')
  filters.setAttribute('role', 'group')
  filters.setAttribute('aria-label', 'Filter messages')
  const newMessages = button('Unread & gifts', 'inbox-filter-new', () => selectFilter('new'), 'setup-choice active')
  const allMessages = button('All', 'inbox-filter-all', () => selectFilter('all'), 'setup-choice')
  newMessages.setAttribute('aria-pressed', 'true')
  allMessages.setAttribute('aria-pressed', 'false')
  filters.append(newMessages, allMessages)
  all.disabled = true
  more.hidden = true
  frame.body.append(filters, status, list)
  frame.footer.append(all, retry, more)

  function visibleMessages(): InboxMessage[] {
    return [...rows.values()].filter(message => filter === 'all' || message.readAt === null || hasUnclaimedGift(message))
  }

  function selectFilter(next: 'new' | 'all'): void {
    if (busy || reveal || filter === next || !alive()) return
    filter = next
    for (const [choice, selected] of [[newMessages, next === 'new'], [allMessages, next === 'all']] as const) {
      choice.classList.toggle('active', selected)
      choice.setAttribute('aria-pressed', String(selected))
    }
    showRows()
  }

  function appendGift(message: InboxMessage, row: HTMLElement, actions: HTMLElement): void {
    const { event } = message
    if (event.kind === 'admin-announcement' && event.sprayCans > 0) {
      const gift = element('div', 'inbox-gift')
      gift.append(createRewardStatus(event.sprayCans, event.claimed ? 'earned' : 'claimable', event.claimed ? 'Gift claimed' : 'Spray cans'))
      row.append(gift)
      if (!event.claimed && access.claim) {
        const collect = button('Claim gift', `inbox-claim-${message.id}`, () => { void claim(message) }, 'button button-primary')
        collect.setAttribute('aria-label', `Claim ${event.sprayCans} spray cans`)
        actions.append(collect)
      }
    }
  }

  function showRows(): void {
    list.replaceChildren()
    const visible = visibleMessages()
    for (const message of visible) list.append(createMessageRow(message))
    const count = unread >= 8 ? '8+' : String(unread)
    newMessages.textContent = `Unread & gifts${unread ? ` · ${count} unread` : ''}`
    status.textContent = inboxStatus(visible.length, count)
    more.hidden = !cursor || (filter === 'new' && unread === 0)
    updateControls()
  }

  function createMessageRow(message: InboxMessage): HTMLElement {
    const labels = copy(message)
    const row = createUiSurface('article', 'inbox-row', 'dense')
    row.dataset.unread = String(message.readAt === null)
    const date = element('time', 'inbox-date', new Date(message.createdAt).toLocaleDateString())
    date.dateTime = new Date(message.createdAt).toISOString()
    const heading = element('h3', 'inbox-title', labels.title)
    const { event } = message
    if (event.kind === 'track-challenge' && event.reaction) heading.append(' ', createRaceReaction(event.reaction))
    if (message.readAt === null) heading.append(element('span', 'inbox-unread', 'New'))
    row.append(date, heading, element('p', 'inbox-description', labels.description))
    appendEventChallenge(event, row)
    const actions = createMessageActions(message, event, labels.action)
    appendGift(message, row, actions)
    if (message.readAt === null) actions.append(button('Mark read', `inbox-read-${message.id}`, () => { void open(message, false) }))
    row.append(actions)
    return row
  }

  function createMessageActions(message: InboxMessage, event: InboxMessage['event'], label: string | undefined): HTMLElement {
    const actions = element('div', 'inbox-actions')
    if (label && (event.kind !== 'track-challenge' || access.openChallenge)) actions.append(button(label, `inbox-open-${message.id}`, () => { void open(message, true) }))
    if (event.kind === 'track-challenge') appendSafetyActions(actions, message.id)
    if (event.kind === 'friend-request') appendFriendActions(actions, event.relationshipId)
    return actions
  }

  function inboxStatus(visibleCount: number, count: string): string {
    if (visibleCount && filter === 'new' && unread === 0) return 'Unclaimed gifts'
    if (visibleCount) return `${count} unread`
    if (filter === 'all') return 'No messages yet.'
    if (unread > 0) return `${count} unread · Load more to see older messages.`
    return 'You’re all caught up.'
  }

  function appendFriendActions(actions: HTMLElement, id: string): void {
    if (!access.resolveFriend) return
    actions.append(
      button('Accept', `inbox-friend-accept-${id}`, () => { void resolveFriend(id, 'accept') }, 'button button-primary'),
      button('Decline', `inbox-friend-decline-${id}`, () => { void resolveFriend(id, 'decline') }),
      button('Block', `inbox-friend-block-${id}`, () => { void resolveFriend(id, 'block') }, 'button button-danger'),
    )
  }

  async function resolveFriend(id: string, action: 'accept' | 'decline' | 'block'): Promise<void> {
    if (busy || !alive() || !access.resolveFriend) return
    busy = true
    updateControls()
    try {
      await access.resolveFriend(id, action, abort.signal)
      if (!alive()) return
      const page = await access.list(undefined, abort.signal)
      if (!alive()) return
      applyPage(page)
    } catch (error) {
      if (alive()) {
        console.error('Friend request resolution failed', error)
        status.textContent = 'Unable to update friend request. Refresh and retry.'
      }
    } finally { busy = false; updateControls() }
  }

  function appendSafetyActions(actions: HTMLElement, id: string): void {
    if (!access.blockChallenge && !access.reportChallenge) return
    const details = element('details')
    details.append(element('summary', '', 'Safety options'))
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

  async function moderate(id: string, action: 'block' | 'report', reason?: CommunityReportReason): Promise<void> {
    if (busy || !alive()) return
    busy = true
    updateControls()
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
    } finally { busy = false; updateControls() }
    if (alive() && action === 'block') await load()
  }

  function updateControls(): void {
    retry.disabled = more.disabled = newMessages.disabled = allMessages.disabled = busy || Boolean(reveal)
    const canComplete = Boolean(unread > 0 || cursor || [...rows.values()].some(hasUnclaimedGift))
    all.disabled = busy || Boolean(reveal) || !canComplete
    all.hidden = !canComplete
    for (const action of list.querySelectorAll<HTMLButtonElement>('button')) action.disabled = busy || Boolean(reveal)
  }

  function applyPage(page: InboxPage, before?: string): void {
    if (!before) rows.clear()
    for (const message of page.items) rows.set(message.id, message)
    cursor = page.nextBefore
    unread = page.unread
    access.changed(unread)
    showRows()
  }

  function showGiftReceipts(receipts: ReadonlyMap<string, PaintTransaction>, missing: boolean): void {
    if (!alive()) return
    if (missing) status.textContent += ' · Gift details unavailable. See Garage → Appearance → History.'
    const rewards: PaintReward[] = PAINT_IDS.flatMap(color => {
      let count = 0
      for (const receipt of receipts.values()) count += receipt.delta[color] ?? 0
      return count > 0 ? [{ color, count }] : []
    })
    if (!rewards.length) return
    reveal = createPaintRewardReveal(rewards, () => {
      reveal?.remove()
      reveal = undefined
      filters.hidden = list.hidden = frame.footer.hidden = false
      updateControls()
      retry.focus()
    })
    filters.hidden = list.hidden = frame.footer.hidden = true
    frame.body.append(reveal)
    reveal.querySelector('button')?.focus()
    updateControls()
  }

  async function completeAll(): Promise<void> {
    if (busy || reveal || !alive()) return
    busy = true
    updateControls()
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
      applyPage(page)
      if (page.unread === 0 && (receipts.size || missing)) status.textContent = '0 unread · Gifts collected'
    } catch (error) {
      if (alive()) {
        console.error('Inbox bulk completion failed', error)
        status.textContent = 'Could not finish all messages. Retry Mark all or Refresh.'
      }
    } finally {
      busy = false
      updateControls()
      showGiftReceipts(receipts, missing)
    }
  }

  async function load(before?: string): Promise<void> {
    if (busy || !alive()) return
    busy = true
    updateControls()
    try {
      const page = await access.list(before, abort.signal)
      if (!alive()) return
      applyPage(page, before)
      // An unread message may sit behind a full page of read history.
      while (filter === 'new' && unread > 0 && cursor && visibleMessages().length === 0) {
        const previous = cursor
        const older = await access.list(previous, abort.signal)
        if (!alive()) return
        if (older.nextBefore && older.nextBefore >= previous) throw new Error('Inbox pagination did not advance.')
        applyPage(older, previous)
      }
    } catch (error) {
      if (alive()) {
        console.error('Inbox read failed', error)
        status.textContent = 'Unable to load messages. Refresh to retry.'
      }
    } finally {
      busy = false
      updateControls()
    }
  }

  async function open(message: InboxMessage, navigate: boolean): Promise<void> {
    if (busy || !alive()) return
    busy = true
    updateControls()
    try {
      if (message.readAt === null) {
        await access.read(message.id, abort.signal)
        if (!alive()) return
        // Refresh the saturated unread count from the server instead of subtracting from 8+.
        const page = await access.list(undefined, abort.signal)
        if (!alive()) return
        mergeReadPage(rows, page, message)
        unread = page.unread
        access.changed(unread)
        showRows()
      }
      if (navigate && alive() && message.event.kind === 'track-challenge' && access.openChallenge) {
        status.textContent = 'Opening challenge…'
        await access.openChallenge(message.id, message.event.revision, abort.signal)
      } else {
        const action = inboxAction(message.event)
        if (navigate && alive() && action) access.navigate(action)
      }
    } catch (error) {
      if (alive()) {
        console.error('Inbox acknowledgement failed', error)
        status.textContent = navigate && message.event.kind === 'track-challenge' ? 'Unable to open challenge. Retry the message.' : 'Unable to update message. Refresh to retry.'
      }
    } finally { busy = false; updateControls() }
  }

  async function claim(message: InboxMessage): Promise<void> {
    if (busy || reveal || !alive() || !access.claim) return
    busy = true
    updateControls()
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
      showRows()
      const page = await access.list(undefined, abort.signal)
      if (!alive()) return
      applyPage(page)
    } catch (error) {
      if (alive()) {
        console.error('Inbox gift claim failed', error)
        status.textContent = receipts.size || missing
          ? 'Gift collected. Unable to refresh messages. Refresh to retry.'
          : 'Unable to claim gift. Refresh to retry.'
      }
    } finally {
      busy = false
      updateControls()
      showGiftReceipts(receipts, missing)
    }
  }

  void load()
  return { element: frame.overlay, dispose: () => abort.abort() }
}
