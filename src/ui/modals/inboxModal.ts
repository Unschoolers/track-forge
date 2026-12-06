import { completeInbox, hasUnclaimedGift } from '@/application/progression/completeInbox'
import type { InboxAction, InboxMessage, InboxPage } from '@/domain/progression/inbox'
import { inboxAction } from '@/domain/progression/inbox'
import { racerCardRarity } from '@/domain/progression/racerCards'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame } from './modalFrame'

interface InboxAccess {
  list(before: string | undefined, signal: AbortSignal): Promise<InboxPage>
  read(id: string, signal: AbortSignal): Promise<void>
  claim?(id: string, signal: AbortSignal): Promise<void>
  current(): boolean
  changed(unread: number): void
  navigate(action: InboxAction): void
}

function copy(message: InboxMessage): { title: string; description: string; action?: string } {
  const event = message.event
  switch (event.kind) {
    case 'cup-result': return { title: 'Weekly Cup results', description: `You finished #${event.rank} of ${event.entrants} and earned a ${racerCardRarity(event.rank, event.entrants)} racer card.`, action: 'View racer cards' }
    case 'admin-announcement': return { title: event.title, description: event.body }
    case 'quest-reward': return { title: 'Quest reward received', description: `${event.paintCans} paint can${event.paintCans === 1 ? '' : 's'} added to your garage.`, action: 'Open Garage' }
  }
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
  const alive = () => !abort.signal.aborted && access.current()
  const more = button('Load more', 'inbox-more', () => { void load(cursor) })
  const retry = button('Refresh', 'inbox-refresh', () => { void load(undefined) })
  const all = button('Mark all as read & claim gifts', 'inbox-read-all', () => { void completeAll() })
  all.disabled = true
  more.hidden = true
  frame.body.append(status, list)
  frame.footer.append(all, retry, more)

  function showRows(): void {
    list.replaceChildren()
    for (const message of rows.values()) {
      const labels = copy(message)
      const row = createUiSurface('article', 'inbox-row', 'dense')
      row.dataset.unread = String(message.readAt === null)
      const date = element('time', 'inbox-date', new Date(message.createdAt).toLocaleDateString())
      date.dateTime = new Date(message.createdAt).toISOString()
      const heading = element('h3', 'inbox-title', labels.title)
      if (message.readAt === null) heading.append(element('span', 'inbox-unread', 'New'))
      row.append(date, heading, element('p', 'inbox-description', labels.description))
      const actions = element('div', 'inbox-actions')
      if (labels.action) actions.append(button(labels.action, 'inbox-open-' + message.id, () => { void open(message, true) }))
      const event = message.event
      if (event.kind === 'admin-announcement' && event.sprayCans > 0) {
        row.append(element('p', 'inbox-description', event.claimed ? 'Gift claimed · ' + event.sprayCans + ' spray cans' : 'Gift · ' + event.sprayCans + ' spray cans'))
        if (!event.claimed && access.claim) actions.append(button('Claim ' + event.sprayCans + ' spray cans', 'inbox-claim-' + message.id, () => { void claim(message) }))
      }
      if (message.readAt === null) actions.append(button('Mark read', 'inbox-read-' + message.id, () => { void open(message, false) }))
      row.append(actions)
      list.append(row)
    }
    status.textContent = rows.size ? (unread >= 8 ? '8+ unread' : unread + ' unread') : 'No messages yet.'
    more.hidden = !cursor
    updateControls()
  }

  function updateControls(): void {
    retry.disabled = more.disabled = busy
    all.disabled = busy || !(unread > 0 || cursor || [...rows.values()].some(hasUnclaimedGift))
    for (const action of list.querySelectorAll<HTMLButtonElement>('button')) action.disabled = busy
  }

  function applyPage(page: InboxPage, before?: string): void {
    if (!before) rows.clear()
    for (const message of page.items) rows.set(message.id, message)
    cursor = page.nextBefore
    unread = page.unread
    access.changed(unread)
    showRows()
  }

  async function completeAll(): Promise<void> {
    if (busy || !alive()) return
    busy = true
    updateControls()
    status.textContent = 'Marking messages read and claiming gifts…'
    try {
      await completeInbox({ ...access, current: alive }, abort.signal)
      if (!alive()) return
      const page = await access.list(undefined, abort.signal)
      if (!alive()) return
      applyPage(page)
      if (page.unread === 0) status.textContent = '0 unread · Gifts collected'
    } catch (error) {
      if (alive()) {
        console.error('Inbox bulk completion failed', error)
        status.textContent = 'Could not finish all messages. Retry Mark all or Refresh.'
      }
    } finally {
      busy = false
      updateControls()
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
        if (page.items.some(item => item.id === message.id)) {
          for (const item of page.items) if (rows.has(item.id)) rows.set(item.id, item)
        } else rows.set(message.id, { ...message, readAt: Date.now() })
        unread = page.unread
        access.changed(unread)
        showRows()
      }
      const action = inboxAction(message.event)
      if (navigate && alive() && action) access.navigate(action)
    } catch (error) {
      if (alive()) {
        console.error('Inbox acknowledgement failed', error)
        status.textContent = 'Unable to update message. Refresh to retry.'
      }
    } finally { busy = false; updateControls() }
  }

  async function claim(message: InboxMessage): Promise<void> {
    if (busy || !alive() || !access.claim) return
    busy = true
    updateControls()
    try {
      await access.claim(message.id, abort.signal)
      if (!alive()) return
      await access.read(message.id, abort.signal)
      if (!alive()) return
      if (message.event.kind === 'admin-announcement') rows.set(message.id, { ...message, readAt: message.readAt ?? Date.now(), event: { ...message.event, claimed: true } })
      showRows()
    } catch (error) {
      if (alive()) {
        console.error('Inbox gift claim failed', error)
        status.textContent = 'Unable to claim gift. Refresh to retry.'
      }
    } finally { busy = false; updateControls() }
    if (alive()) await load()
  }

  void load()
  return { element: frame.overlay, dispose: () => abort.abort() }
}
