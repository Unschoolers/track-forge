import { waitForUpdate } from '../fixtures/waitForUpdate'
import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createInboxModal } from '@/ui/modals/inboxModal'
import { decodeInboxMessage, inboxAction, type InboxMessage, type InboxPage } from '@/domain/progression/inbox'
import { updateInboxShortcut } from '@/ui/screens/homeScreen'
import type { PaintTransaction } from '@/domain/progression/paintTransaction'
import { AppNavigation } from '@/application/appNavigation'
import type { AppSnapshot } from '@/application/appState'

const now = 1_800_000_000_000
const message: InboxMessage = { id: `${now}:${'a'.repeat(64)}`, createdAt: now, readAt: null,
  event: { kind: 'quest-reward', receiptId: 'paint:quest:daily:123:finish', paintCans: 2 } }

describe('inbox typed events', () => {
  it('opens Friends from the labeled shortcut only when available', () => {
    const access = { list: async () => ({ items: [], unread: 0 }), read: vi.fn(), navigate: vi.fn(), changed: vi.fn(), current: () => true }
    const available = createInboxModal({ ...access, showFriends: true }, vi.fn())
    const unavailable = createInboxModal(access, vi.fn())
    try {
      const shortcut = available.element.querySelector<HTMLButtonElement>('[data-action="inbox-friends"]')
      expect(shortcut?.textContent).toBe('Friends')
      expect(unavailable.element.querySelector('[data-action="inbox-friends"]')).toBeNull()
      shortcut?.click()
      expect(access.navigate).toHaveBeenCalledExactlyOnceWith({ kind: 'view-friends' })
    } finally {
      available.dispose()
      unavailable.dispose()
    }
  })

  it('opens pending requests directly from Home without entering Inbox', () => {
    let state = { mode: 'home', overlay: { type: 'none' } } as AppSnapshot
    const navigation = new AppNavigation({
      snapshot: () => state,
      update: (next: AppSnapshot) => { state = next },
      nearbyFlow: { closeNearbyOverlay: () => false },
    } as unknown as ConstructorParameters<typeof AppNavigation>[0])
    navigation.dispatch({ type: 'open-friends', requests: true })
    expect(state.overlay).toEqual({ type: 'friends', requests: true })
    navigation.dispatch({ type: 'close-overlay' })
    expect(state.overlay.type).toBe('none')
    navigation.dispatch({ type: 'open-friends' })
    expect(state.overlay).toEqual({ type: 'friends' })
  })

  it('opens Friends from Inbox and closes it with Back', () => {
    let state = { mode: 'home', overlay: { type: 'inbox' } } as AppSnapshot
    const navigation = new AppNavigation({
      snapshot: () => state,
      update: (next: AppSnapshot) => { state = next },
      nearbyFlow: { closeNearbyOverlay: () => false },
    } as unknown as ConstructorParameters<typeof AppNavigation>[0])
    const modal = createInboxModal({
      list: async () => ({ items: [], unread: 0 }), read: vi.fn(),
      navigate: action => { navigation.dispatch({ type: 'open-inbox-action', action }) },
      changed: vi.fn(), current: () => true, showFriends: true,
    }, vi.fn())
    try {
      modal.element.querySelector<HTMLButtonElement>('[data-action="inbox-friends"]')?.click()
      expect(state.overlay.type).toBe('friends')
      navigation.dispatch({ type: 'close-overlay' })
      expect(state.overlay.type).toBe('none')
    } finally { modal.dispose() }
  })

  it('rejects unknown event types and derives navigation from validated data', () => {
    expect(decodeInboxMessage({ ...message, event: { kind: 'open-url', url: 'https://example.com' } })).toBeNull()
    expect(decodeInboxMessage(message)).toEqual(message)
    expect(inboxAction(message.event)).toEqual({ kind: 'view-garage' })
  })

  it('renders the unread cap and hides the badge at zero', () => {
    const root = document.createElement('div')
    root.innerHTML = '<button data-action="inbox"></button><span class="inbox-badge"></span>'
    updateInboxShortcut(root, 8)
    expect(root.querySelector('.inbox-badge')?.textContent).toBe('8+')
    expect(root.querySelector('button')?.getAttribute('aria-label')).toBe('Inbox · 8+ unread')
    updateInboxShortcut(root, 0)
    expect(root.querySelector<HTMLElement>('.inbox-badge')?.hidden).toBe(true)
  })

  it('defaults to new messages and switches to history without fetching again', async () => {
    const old = { ...message, id: `${now}:${'b'.repeat(64)}`, readAt: now,
      event: { kind: 'admin-announcement' as const, announcementId: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307', title: 'Old news', body: 'History', sprayCans: 0, claimed: false } }
    const list = vi.fn(async () => ({ items: [old, message], unread: 1 }))
    const modal = createInboxModal({ list, read: vi.fn(), navigate: vi.fn(), changed: vi.fn(), current: () => true }, vi.fn())
    const select = (filter: string) => modal.element.querySelector<HTMLButtonElement>(`[data-action="inbox-filter-${filter}"]`)
    await waitForUpdate(() => expect(select('new')?.textContent).toBe('Unread & gifts · 1'))
    expect(select('new')?.getAttribute('aria-label')).toBe('Unread & gifts, 1 unread')
    expect(select('new')?.getAttribute('aria-pressed')).toBe('true')
    expect(modal.element.textContent).not.toContain('Old news')
    select('all')?.click()
    expect(select('all')?.getAttribute('aria-pressed')).toBe('true')
    expect(modal.element.textContent).toContain('Old news')
    select('new')?.click()
    expect(modal.element.textContent).not.toContain('Old news')
    expect(list).toHaveBeenCalledOnce()
    modal.dispose()
  })

  it('finds unread messages behind a page of read history', async () => {
    const old = { ...message, id: `${now}:${'b'.repeat(64)}`, readAt: now }
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [old], unread: 1, nextBefore: old.id })
      .mockResolvedValueOnce({ items: [message], unread: 1 })
    const modal = createInboxModal({ list, read: vi.fn(), navigate: vi.fn(), changed: vi.fn(), current: () => true }, vi.fn())
    await waitForUpdate(() => expect(modal.element.querySelectorAll('.inbox-row')).toHaveLength(1))
    expect(modal.element.querySelector('.inbox-row')?.getAttribute('data-unread')).toBe('true')
    expect(list).toHaveBeenNthCalledWith(2, old.id, expect.any(AbortSignal))
    modal.dispose()
  })

  it('refreshes from the header and presents the unread count only in the filter', async () => {
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [message], unread: 1 })
      .mockResolvedValueOnce({ items: [{ ...message, readAt: now }], unread: 0 })
    const modal = createInboxModal({ list, read: vi.fn(), navigate: vi.fn(), changed: vi.fn(), current: () => true }, vi.fn())
    const refresh = () => modal.element.querySelector<HTMLButtonElement>('[data-action="inbox-refresh"]')
    try {
      expect(modal.element.textContent).toContain('Loading messages…')
      expect(modal.element.querySelector('.modal-body')?.textContent).not.toContain('Loading messages…')
      await waitForUpdate(() => expect(refresh()?.disabled).toBe(false))
      expect(modal.element.textContent).not.toContain('Loading messages…')
      expect(refresh()?.getAttribute('aria-label')).toBe('Refresh inbox')
      expect(modal.element.querySelector('[data-action="inbox-filter-new"]')?.getAttribute('aria-label')).toBe('Unread & gifts, 1 unread')
      expect(modal.element.querySelector('.inbox-status')?.textContent).toBe('')
      const row = modal.element.querySelector('.inbox-row')
      expect(row).not.toBeNull()
      refresh()?.click()
      expect(modal.element.textContent).toContain('Loading messages…')
      expect(modal.element.querySelector('.modal-body')?.textContent).not.toContain('Loading messages…')
      expect(modal.element.querySelector('.inbox-row')).toBe(row)
      expect(refresh()?.disabled).toBe(true)
      await waitForUpdate(() => expect(modal.element.textContent).toContain('all caught up'))
      expect(modal.element.textContent).not.toContain('Loading messages…')
      expect(list).toHaveBeenCalledTimes(2)
    } finally { modal.dispose() }
  })

  it('loads the next retained page without dropping or duplicating earlier messages', async () => {
    const older = { ...message, id: `${now - 1}:${'b'.repeat(64)}`, readAt: now }
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [message], unread: 1, nextBefore: message.id })
      .mockResolvedValueOnce({ items: [older], unread: 1 })
    const modal = createInboxModal({ list, read: vi.fn(), navigate: vi.fn(), changed: vi.fn(), current: () => true }, vi.fn())
    const more = () => modal.element.querySelector<HTMLButtonElement>('[data-action="inbox-more"]')
    try {
      await waitForUpdate(() => expect(more()?.disabled).toBe(false))
      expect(modal.element.querySelectorAll('.inbox-row')).toHaveLength(1)
      modal.element.querySelector<HTMLButtonElement>('[data-action="inbox-filter-all"]')?.click()
      more()?.click()
      await waitForUpdate(() => expect(modal.element.querySelectorAll('.inbox-row')).toHaveLength(2))
      expect(list).toHaveBeenNthCalledWith(2, message.id, expect.any(AbortSignal))
      expect(modal.element.querySelectorAll('.inbox-row [data-action^="inbox-open-"]')).toHaveLength(2)
    } finally { modal.dispose() }
  })

  it('removes a read message from New while preserving it in All', async () => {
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [message], unread: 1 })
      .mockResolvedValueOnce({ items: [{ ...message, readAt: now + 1 }], unread: 0 })
    const modal = createInboxModal({ list, read: vi.fn(async () => undefined), navigate: vi.fn(), changed: vi.fn(), current: () => true }, vi.fn())
    const read = () => modal.element.querySelector<HTMLButtonElement>(`[data-action="inbox-read-${message.id}"]`)
    await waitForUpdate(() => expect(read()?.disabled).toBe(false))
    read()?.click()
    await waitForUpdate(() => expect(modal.element.textContent).toContain('all caught up'))
    expect(modal.element.querySelector('.inbox-row')).toBeNull()
    modal.element.querySelector<HTMLButtonElement>('[data-action="inbox-filter-all"]')?.click()
    expect(modal.element.querySelector('.inbox-row')?.getAttribute('data-unread')).toBe('false')
    modal.dispose()
  })

  it('acknowledges a message before opening its contextual destination', async () => {
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [message], unread: 1 })
      .mockResolvedValueOnce({ items: [{ ...message, readAt: now + 1 }], unread: 0 })
    const read = vi.fn(async () => undefined)
    const navigate = vi.fn()
    const changed = vi.fn()
    const modal = createInboxModal({ list, read, navigate, changed, current: () => true }, vi.fn())
    await waitForUpdate(() => expect(modal.element.textContent).toContain('2 paint cans'))
    const action = modal.element.querySelector<HTMLButtonElement>(`[data-action="inbox-open-${message.id}"]`)
    expect(action).toBeDefined()
    action?.click()
    await waitForUpdate(() => expect(navigate).toHaveBeenCalledWith({ kind: 'view-garage' }))
    expect(read).toHaveBeenCalledWith(message.id, expect.any(AbortSignal))
    expect(changed).toHaveBeenLastCalledWith(0)
    modal.dispose()
  })

  it('seals a challenge until opened, then downloads its exact revision only when racing', async () => {
    const revision = 'b'.repeat(64)
    const challenge: InboxMessage = { ...message, event: { kind: 'track-challenge', sender: 'Racer One', senderKey: 'c'.repeat(64), trackName: 'City Harbor', revision, targetTime: 84.382, reaction: 'seriously' } }
    expect(decodeInboxMessage(challenge)).toEqual(challenge)
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [challenge], unread: 1 })
      .mockResolvedValue({ items: [{ ...challenge, readAt: now + 1 }], unread: 0 })
    const read = vi.fn(async () => undefined)
    const openChallenge = vi.fn(async () => undefined)
    const claim = vi.fn(async () => undefined)
    const navigate = vi.fn()
    const modal = createInboxModal({ list, read, openChallenge, claim, navigate, changed: vi.fn(), current: () => true }, vi.fn())
    const action = (name: string) => modal.element.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
    try {
      await waitForUpdate(() => expect(action(`inbox-open-${challenge.id}`)).not.toBeNull())
      const row = requireFixture(modal.element.querySelector('.inbox-row'))
      expect(row.textContent).toContain('Racer One')
      expect(row.textContent).not.toContain('City Harbor')
      expect(row.textContent).not.toContain('Try to beat my score!')
      expect(row.textContent).not.toContain('84.382')
      expect(row.outerHTML).not.toContain('b'.repeat(64))
      expect(row.querySelector('.race-reaction')).toBeNull()
      action(`inbox-open-${challenge.id}`)?.click()
      await waitForUpdate(() => expect(modal.element.querySelector('.inbox-challenge-reveal')?.getAttribute('data-phase')).toBe('opening'))
      expect(read).toHaveBeenCalledExactlyOnceWith(challenge.id, expect.any(AbortSignal))
      expect(modal.element.textContent).not.toContain('City Harbor')
      expect(openChallenge).not.toHaveBeenCalled()
      action('inbox-challenge-skip')?.click()
      expect(modal.element.querySelector('.inbox-challenge-track')?.textContent).toBe('City Harbor')
      expect(modal.element.querySelector('.inbox-challenge-time')?.textContent).toContain('Target')
      action('inbox-challenge-race')?.click()
      await waitForUpdate(() => expect(openChallenge).toHaveBeenCalledExactlyOnceWith(challenge.id, revision, expect.any(AbortSignal)))
      expect(read.mock.invocationCallOrder[0]).toBeLessThan(requireFixture(openChallenge.mock.invocationCallOrder[0]))
      expect(claim).not.toHaveBeenCalled()
      expect(navigate).not.toHaveBeenCalled()
    } finally { modal.dispose() }
  })

  it('reveals a previously read challenge on every explicit open without acknowledging it again', async () => {
    const challenge: InboxMessage = { ...message, readAt: now, event: { kind: 'track-challenge', sender: 'Racer One', senderKey: 'c'.repeat(64), trackName: 'City Harbor', revision: 'b'.repeat(64), targetTime: 84.382 } }
    const read = vi.fn(async () => undefined)
    const openChallenge = vi.fn(async () => undefined)
    const modal = createInboxModal({ list: async () => ({ items: [challenge], unread: 0 }), read, openChallenge, navigate: vi.fn(), changed: vi.fn(), current: () => true }, vi.fn())
    const action = (name: string) => modal.element.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
    try {
      await waitForUpdate(() => expect(action('inbox-filter-all')?.disabled).toBe(false))
      action('inbox-filter-all')?.click()
      action(`inbox-open-${challenge.id}`)?.click()
      await waitForUpdate(() => expect(action('inbox-challenge-skip')).not.toBeNull())
      action('inbox-challenge-skip')?.click()
      expect(action('inbox-challenge-back')).toBeNull()
      action('close-dialog')?.click()
      expect(modal.element.querySelector('.inbox-challenge-reveal')).toBeNull()
      action(`inbox-open-${challenge.id}`)?.click()
      await waitForUpdate(() => expect(modal.element.querySelector('.inbox-challenge-reveal')?.getAttribute('data-phase')).toBe('opening'))
      expect(read).not.toHaveBeenCalled()
      expect(openChallenge).not.toHaveBeenCalled()
    } finally { modal.dispose() }
  })

  it('keeps safety actions available on sealed challenges', async () => {
    const challenge: InboxMessage = { ...message, event: { kind: 'track-challenge', sender: 'Racer One', senderKey: 'c'.repeat(64), trackName: 'City Harbor', revision: 'b'.repeat(64), targetTime: 84.382 } }
    const reportChallenge = vi.fn(async () => undefined)
    const blockChallenge = vi.fn(async () => undefined)
    const modal = createInboxModal({ list: async () => ({ items: [challenge], unread: 1 }), read: vi.fn(), openChallenge: vi.fn(),
      reportChallenge, blockChallenge, navigate: vi.fn(), changed: vi.fn(), current: () => true }, vi.fn())
    try {
      const report = () => modal.element.querySelector<HTMLButtonElement>(`[data-action="inbox-report-${challenge.id}"]`)
      await waitForUpdate(() => expect(report()?.disabled).toBe(false))
      const safety = requireFixture(report()?.closest('details'))
      expect(safety.querySelector('summary')?.getAttribute('aria-label')).toBe('Message options')
      safety.open = true
      const reason = requireFixture(safety.querySelector('select'))
      reason.value = 'spam'
      report()?.click()
      await waitForUpdate(() => expect(reportChallenge).toHaveBeenCalledExactlyOnceWith(challenge.id, 'spam', expect.any(AbortSignal)))
      await waitForUpdate(() => expect(modal.element.querySelector<HTMLButtonElement>(`[data-action="inbox-block-${challenge.id}"]`)?.disabled).toBe(false))
      modal.element.querySelector<HTMLButtonElement>(`[data-action="inbox-block-${challenge.id}"]`)?.click()
      await waitForUpdate(() => expect(blockChallenge).toHaveBeenCalledExactlyOnceWith(challenge.id, expect.any(AbortSignal)))
      expect(modal.element.querySelector('.inbox-challenge-reveal')).toBeNull()
    } finally { modal.dispose() }
  })

  it('offers one primary challenge tap and keeps read and safety actions in a disclosure', async () => {
    const challenge: InboxMessage = { ...message, event: { kind: 'track-challenge', sender: 'Racer One', senderKey: 'c'.repeat(64), trackName: 'City Harbor', revision: 'b'.repeat(64), targetTime: 84.382 } }
    const read = vi.fn(async () => undefined)
    const modal = createInboxModal({ list: async () => ({ items: [challenge], unread: 1 }), read,
      reportChallenge: vi.fn(), blockChallenge: vi.fn(), navigate: vi.fn(), changed: vi.fn(), current: () => true }, vi.fn())
    try {
      await waitForUpdate(() => expect(modal.element.querySelector('.inbox-row')).not.toBeNull())
      const row = requireFixture(modal.element.querySelector('.inbox-row'))
      const primary = requireFixture(row.querySelector<HTMLButtonElement>(`[data-action="inbox-open-${challenge.id}"]`))
      const disclosure = requireFixture(row.querySelector('details'))
      expect(primary.tagName).toBe('BUTTON')
      expect(primary.querySelector('button, a, summary, select')).toBeNull()
      expect([...row.querySelectorAll('button, a, summary, select')].filter(node => !disclosure.contains(node))).toEqual([primary])
      expect(disclosure.open).toBe(false)
      expect(disclosure.querySelector(`[data-action="inbox-read-${challenge.id}"]`)).not.toBeNull()
      expect(disclosure.querySelector(`[data-action="inbox-report-${challenge.id}"]`)).not.toBeNull()
      expect(disclosure.querySelector(`[data-action="inbox-block-${challenge.id}"]`)).not.toBeNull()
      expect(row.textContent).not.toContain('City Harbor')
      expect(row.querySelector('.inbox-unread')).toBeNull()
      expect(modal.element.querySelector('[data-action="inbox-refresh"]')).not.toBeNull()
      expect(modal.element.querySelector<HTMLButtonElement>('[data-action="inbox-read-all"]')?.disabled).toBe(false)
      disclosure.open = true
      disclosure.querySelector<HTMLButtonElement>(`[data-action="inbox-read-${challenge.id}"]`)?.click()
      await waitForUpdate(() => expect(read).toHaveBeenCalledExactlyOnceWith(challenge.id, expect.any(AbortSignal)))
      expect(modal.element.querySelector('.inbox-challenge-reveal')).toBeNull()
    } finally { modal.dispose() }
  })

  it('retries a failed acknowledgement without revealing early or accepting duplicate taps', async () => {
    const challenge: InboxMessage = { ...message, event: { kind: 'track-challenge', sender: 'Racer One', senderKey: 'c'.repeat(64), trackName: 'City Harbor', revision: 'b'.repeat(64), targetTime: 84.382 } }
    let finishRead: () => void = () => undefined
    const read = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('Offline'))
      .mockImplementationOnce(() => new Promise<void>(resolve => { finishRead = resolve }))
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const modal = createInboxModal({ list: async () => ({ items: [challenge], unread: 1 }), read, openChallenge: vi.fn(),
      navigate: vi.fn(), changed: vi.fn(), current: () => true }, vi.fn())
    const open = () => modal.element.querySelector<HTMLButtonElement>(`[data-action="inbox-open-${challenge.id}"]`)
    try {
      await waitForUpdate(() => expect(open()?.disabled).toBe(false))
      open()?.click()
      await waitForUpdate(() => expect(modal.element.textContent).toContain('Unable to open challenge'))
      expect(modal.element.querySelector('.inbox-challenge-reveal')).toBeNull()
      open()?.click()
      open()?.click()
      expect(read).toHaveBeenCalledTimes(2)
      expect(modal.element.querySelector('.inbox-challenge-reveal')).toBeNull()
      finishRead()
      await waitForUpdate(() => expect(modal.element.querySelector('.inbox-challenge-reveal')).not.toBeNull())
    } finally { modal.dispose(); log.mockRestore() }
  })

  it('keeps failed downloads in details and retries the same signed revision once', async () => {
    const revision = 'b'.repeat(64)
    const challenge: InboxMessage = { ...message, event: { kind: 'track-challenge', sender: 'Racer One', senderKey: 'c'.repeat(64), trackName: 'City Harbor', revision, targetTime: 84.382 } }
    const read = vi.fn(async () => undefined)
    let finishDownload: () => void = () => undefined
    const openChallenge = vi.fn<() => Promise<void>>().mockRejectedValueOnce(new Error('Offline'))
      .mockImplementationOnce(() => new Promise<void>(resolve => { finishDownload = resolve }))
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const modal = createInboxModal({ list: async () => ({ items: [challenge], unread: 1 }), read, openChallenge,
      navigate: vi.fn(), changed: vi.fn(), current: () => true }, vi.fn())
    const action = (name: string) => modal.element.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
    try {
      await waitForUpdate(() => expect(action(`inbox-open-${challenge.id}`)?.disabled).toBe(false))
      action(`inbox-open-${challenge.id}`)?.click()
      await waitForUpdate(() => expect(action('inbox-challenge-skip')).not.toBeNull())
      action('inbox-challenge-skip')?.click()
      action('inbox-challenge-race')?.click()
      await waitForUpdate(() => expect(modal.element.textContent).toContain('Unable to open challenge. Retry.'))
      expect(modal.element.querySelector('.inbox-challenge-reveal')?.getAttribute('data-phase')).toBe('details')
      expect(action('inbox-challenge-race')?.disabled).toBe(false)
      action('inbox-challenge-race')?.click()
      action('inbox-challenge-race')?.click()
      expect(openChallenge).toHaveBeenCalledTimes(2)
      expect(openChallenge).toHaveBeenNthCalledWith(1, challenge.id, revision, expect.any(AbortSignal))
      expect(openChallenge).toHaveBeenNthCalledWith(2, challenge.id, revision, expect.any(AbortSignal))
      expect(read).toHaveBeenCalledOnce()
      finishDownload()
      await waitForUpdate(() => expect(action('inbox-challenge-race')?.disabled).toBe(false))
    } finally { modal.dispose(); log.mockRestore() }
  })

  it.each(['header', 'android'] as const)('returns to inbox on %s Back and aborts the pending download', async method => {
    const challenge: InboxMessage = { ...message, readAt: now, event: { kind: 'track-challenge', sender: 'Racer One', senderKey: 'c'.repeat(64), trackName: 'City Harbor', revision: 'b'.repeat(64), targetTime: 84.382 } }
    let finishDownload: () => void = () => undefined
    const openChallenge = vi.fn((_id: string, _revision: string, _signal: AbortSignal) =>
      new Promise<void>(resolve => { finishDownload = resolve }))
    const close = vi.fn()
    const modal = createInboxModal({ list: async () => ({ items: [challenge], unread: 0 }), read: vi.fn(), openChallenge,
      navigate: vi.fn(), changed: vi.fn(), current: () => true }, close)
    const action = (name: string) => modal.element.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
    try {
      await waitForUpdate(() => expect(action('inbox-filter-all')?.disabled).toBe(false))
      action('inbox-filter-all')?.click()
      action(`inbox-open-${challenge.id}`)?.click()
      await waitForUpdate(() => expect(action('inbox-challenge-skip')).not.toBeNull())
      action('inbox-challenge-skip')?.click()
      action('inbox-challenge-race')?.click()
      const signal = requireFixture(openChallenge.mock.calls[0]?.[2])
      expect(signal.aborted).toBe(false)
      if (method === 'header') action('close-dialog')?.click()
      else {
        const back = new Event('trackforge:android-back', { cancelable: true })
        window.dispatchEvent(back)
        expect(back.defaultPrevented).toBe(true)
      }
      expect(signal.aborted).toBe(true)
      expect(modal.element.querySelector('.inbox-challenge-reveal')).toBeNull()
      expect(close).not.toHaveBeenCalled()
      finishDownload()
      await Promise.resolve()
      expect(modal.element.querySelector('.inbox-challenge-reveal')).toBeNull()
      expect(modal.element.textContent).not.toContain('Opening challenge')
      expect(action(`inbox-open-${challenge.id}`)).not.toBeNull()
    } finally { modal.dispose() }
  })


  it('shows an event challenge and routes to Quests after marking its inbox message read', async () => {
    const event: InboxMessage['event'] = {
      kind: 'admin-announcement',
      announcementId: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307',
      title: 'Weekend sprint',
      body: 'Race with the community.',
      sprayCans: 0,
      claimed: false,
      challenge: { objective: 'win', car: null, target: 3, durationHours: 24, rewardColor: 'gold', rewardCount: 1 },
    }
    const challenge: InboxMessage = { ...message, event }
    const readMessage: InboxMessage = { ...challenge, readAt: now + 1 }
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [challenge], unread: 1 })
      .mockResolvedValueOnce({ items: [readMessage], unread: 0 })
    const read = vi.fn(async () => undefined)
    const navigate = vi.fn()
    const claim = vi.fn(async () => undefined)
    const modal = createInboxModal({ list, read, navigate, claim, changed: vi.fn(), current: () => true }, vi.fn())
    try {
      await waitForUpdate(() => expect(modal.element.textContent).toContain('Live event challenge'))
      expect(decodeInboxMessage(challenge)).toEqual(challenge)
      expect(inboxAction(event)).toEqual({ kind: 'view-quests' })
      expect(modal.element.querySelector('.inbox-event-objective')?.textContent).toBe('Win 3 races')
      expect(modal.element.querySelector('.inbox-event-reward')?.textContent).toContain('Reward · 1 can · Red · Super rare · Gold paint')
      const action = modal.element.querySelector<HTMLButtonElement>(`[data-action="inbox-open-${challenge.id}"]`)
      action?.click()
      await waitForUpdate(() => expect(navigate).toHaveBeenCalledWith({ kind: 'view-quests' }))
      expect(read).toHaveBeenCalledExactlyOnceWith(challenge.id, expect.any(AbortSignal))
      expect(read.mock.invocationCallOrder[0]).toBeLessThan(requireFixture(navigate.mock.invocationCallOrder[0]))
      expect(claim).not.toHaveBeenCalled()
    } finally { modal.dispose() }
  })

  it('accepts a friend request inline without navigating or granting rewards', async () => {
    const relationshipId = 'b4311ce9-984a-4f0a-9158-1e7b91a0b307'
    const request: InboxMessage = { ...message, event: { kind: 'friend-request', sender: 'MaxRacer', relationshipId } }
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [request], unread: 1 })
      .mockResolvedValueOnce({ items: [], unread: 0 })
    const resolveFriend = vi.fn(async () => undefined)
    const navigate = vi.fn()
    const claim = vi.fn(async () => undefined)
    const changed = vi.fn()
    const modal = createInboxModal({ list, resolveFriend, navigate, claim, changed, read: vi.fn(), current: () => true }, vi.fn())
    const accept = () => modal.element.querySelector<HTMLButtonElement>(`[data-action="inbox-friend-accept-${relationshipId}"]`)
    await waitForUpdate(() => expect(accept()?.disabled).toBe(false))
    accept()?.click()
    await waitForUpdate(() => expect(changed).toHaveBeenLastCalledWith(0))
    expect(resolveFriend).toHaveBeenCalledExactlyOnceWith(relationshipId, 'accept', expect.any(AbortSignal))
    expect(navigate).not.toHaveBeenCalled()
    expect(claim).not.toHaveBeenCalled()
    expect(accept()).toBeNull()
    modal.dispose()
  })

  it('offers bulk completion even with zero unread when a gift is outstanding', async () => {
    const event = { kind: 'admin-announcement' as const,
      announcementId: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307', title: 'Gift', body: 'Enjoy', sprayCans: 100, claimed: false }
    const gift: InboxMessage = { ...message, readAt: now, event }
    const claimed: InboxMessage = { ...gift, event: { ...event, claimed: true } }
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [gift], unread: 0 })
      .mockResolvedValueOnce({ items: [gift], unread: 0 })
      .mockResolvedValueOnce({ items: [claimed], unread: 0 })
    const claim = vi.fn(async () => undefined)
    const read = vi.fn(async () => undefined)
    const changed = vi.fn()
    const modal = createInboxModal({ list, claim, read, changed, navigate: vi.fn(), current: () => true }, vi.fn())
    const all = modal.element.querySelector<HTMLButtonElement>('[data-action="inbox-read-all"]')
    await waitForUpdate(() => expect(all?.disabled).toBe(false))
    expect(all?.textContent).toBe('Read & claim all')
    expect(modal.element.querySelector('.inbox-status')?.textContent).toBe('Unclaimed gifts')
    expect(modal.element.querySelector('.inbox-gift .reward-status-amount')?.textContent).toBe('+100')
    expect(modal.element.querySelector('.inbox-gift [data-reward-state="claimable"]')).not.toBeNull()
    all?.click()
    expect(all?.disabled).toBe(true)
    await waitForUpdate(() => expect(all?.disabled).toBe(true))
    await waitForUpdate(() => expect(modal.element.querySelector<HTMLButtonElement>('[data-action="inbox-filter-all"]')?.disabled).toBe(false))
    modal.element.querySelector<HTMLButtonElement>('[data-action="inbox-filter-all"]')?.click()
    expect(modal.element.textContent).toContain('Gift claimed')
    expect(claim).toHaveBeenCalledExactlyOnceWith(gift.id, expect.any(AbortSignal))
    expect(read).not.toHaveBeenCalled()
    expect(changed).toHaveBeenLastCalledWith(0)
    expect(all?.disabled).toBe(true)
    modal.dispose()
  })

  it('keeps a read gift in Unread & gifts without presenting zero unread as the status', async () => {
    const event = { kind: 'admin-announcement' as const,
      announcementId: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307', title: 'Race weekend gift', body: 'A little something for the garage.', sprayCans: 100, claimed: false }
    const gift: InboxMessage = { ...message, readAt: now, event }
    const list = vi.fn(async () => ({ items: [gift], unread: 0 }))
    const modal = createInboxModal({ list, read: vi.fn(), claim: vi.fn(async () => undefined), navigate: vi.fn(), changed: vi.fn(), current: () => true }, vi.fn())
    const claim = () => modal.element.querySelector<HTMLButtonElement>(`[data-action="inbox-claim-${gift.id}"]`)
    try {
      await waitForUpdate(() => expect(claim()?.disabled).toBe(false))
      expect(modal.element.querySelector('[data-action="inbox-filter-new"]')?.textContent).toBe('Unread & gifts')
      expect(modal.element.querySelector('.inbox-row')?.getAttribute('data-unread')).toBe('false')
      expect(modal.element.querySelector('.inbox-gift .reward-status-amount')?.textContent).toBe('+100')
      expect(claim()?.getAttribute('aria-label')).toBe('Claim 100 spray cans')
      expect(modal.element.querySelectorAll(`[data-action="inbox-claim-${gift.id}"]`)).toHaveLength(1)
      expect(modal.element.querySelector('.inbox-status')?.textContent).toBe('Unclaimed gifts')
      expect(modal.element.textContent).not.toContain('0 unread')
    } finally { modal.dispose() }
  })

  it('allows a failed gift claim to be retried and ignores duplicate taps while retrying', async () => {
    const event = { kind: 'admin-announcement' as const,
      announcementId: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307', title: 'Race weekend gift', body: 'A little something for the garage.', sprayCans: 2, claimed: false }
    const gift: InboxMessage = { ...message, event }
    const claimed: InboxMessage = { ...gift, readAt: now, event: { ...event, claimed: true } }
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [gift], unread: 1 })
      .mockResolvedValueOnce({ items: [claimed], unread: 0 })
    const transaction: PaintTransaction = { id: `paint:inbox:${event.announcementId}`, kind: 'paint-transaction',
      schemaVersion: 1, economyVersion: 1, sequence: 2, timestamp: now, type: 'inbox-gift',
      sourceId: `inbox:${event.announcementId}`, delta: { blue: 2 } }
    const claim = vi.fn<() => Promise<PaintTransaction | undefined>>()
      .mockRejectedValueOnce(new Error('Network unavailable'))
      .mockResolvedValueOnce(transaction)
    const modal = createInboxModal({ list, claim, read: vi.fn(async () => undefined), navigate: vi.fn(), changed: vi.fn(), current: () => true }, vi.fn())
    const action = () => modal.element.querySelector<HTMLButtonElement>(`[data-action="inbox-claim-${gift.id}"]`)
    try {
      await waitForUpdate(() => expect(action()?.disabled).toBe(false))
      action()?.click()
      await waitForUpdate(() => expect(modal.element.textContent).toContain('Unable to claim gift. Refresh to retry.'))
      expect(action()?.disabled).toBe(false)
      action()?.click()
      action()?.click()
      await waitForUpdate(() => expect(modal.element.querySelector('.paint-reward-reveal')).not.toBeNull())
      expect(claim).toHaveBeenCalledTimes(2)
      expect(modal.element.querySelector('.paint-reward-reveal')?.textContent).toContain('+2 cans')
    } finally { modal.dispose() }
  })

  it('reveals exact gift colors and returns to the inbox on Continue', async () => {
    const event = { kind: 'admin-announcement' as const,
      announcementId: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307', title: 'Gift', body: 'Enjoy', sprayCans: 3, claimed: false }
    const gift: InboxMessage = { ...message, event }
    const transaction: PaintTransaction = { id: `paint:inbox:${event.announcementId}`, kind: 'paint-transaction',
      schemaVersion: 1, economyVersion: 1, sequence: 2, timestamp: now, type: 'inbox-gift',
      sourceId: `inbox:${event.announcementId}`, delta: { silver: 1, blue: 2 } }
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [gift], unread: 1 })
      .mockResolvedValueOnce({ items: [{ ...gift, readAt: now, event: { ...event, claimed: true } }], unread: 0 })
    const claim = vi.fn(async () => transaction)
    const modal = createInboxModal({ list, claim, read: vi.fn(), navigate: vi.fn(), changed: vi.fn(), current: () => true }, vi.fn())
    const control = () => modal.element.querySelector<HTMLButtonElement>(`[data-action="inbox-claim-${gift.id}"]`)
    await waitForUpdate(() => expect(control()?.disabled).toBe(false))
    control()?.click()
    await waitForUpdate(() => expect(modal.element.querySelector('.paint-reward-reveal')).not.toBeNull())
    const reveal = modal.element.querySelector('.paint-reward-reveal')
    expect(reveal?.textContent).toContain('+3 cans')
    expect(reveal?.querySelector('.paint-reward-card[data-paint-color="silver"]')?.textContent).toContain('×1')
    expect(reveal?.querySelector('.paint-reward-card[data-paint-color="blue"]')?.textContent).toContain('×2')
    expect(modal.element.querySelector<HTMLElement>('.inbox-list')?.hidden).toBe(true)
    reveal?.querySelector<HTMLButtonElement>('[data-action="dismiss-paint-reward"]')?.click()
    expect(modal.element.querySelector('.paint-reward-reveal')).toBeNull()
    expect(modal.element.querySelector<HTMLElement>('.inbox-list')?.hidden).toBe(false)
    expect(modal.element.querySelector('.inbox-row')).toBeNull()
    modal.element.querySelector<HTMLButtonElement>('[data-action="inbox-filter-all"]')?.click()
    expect(modal.element.textContent).toContain('Gift claimed')
    expect(claim).toHaveBeenCalledOnce()
    modal.dispose()
  })

  it('aggregates confirmed bulk receipts even when a later gift fails', async () => {
    const gift = (hash: string, announcementId: string): InboxMessage => ({ ...message, id: `${now}:${hash.repeat(64)}`,
      event: { kind: 'admin-announcement', announcementId, title: 'Gift', body: 'Enjoy', sprayCans: 2, claimed: false } })
    const gifts = [gift('c', 'b4311ce9-984a-4f0a-9158-1e7b91a0b307'),
      gift('b', 'b4311ce9-984a-4f0a-9158-1e7b91a0b308'), gift('a', 'b4311ce9-984a-4f0a-9158-1e7b91a0b309')]
    const receipt = (id: string, sequence: number, delta: PaintTransaction['delta']): PaintTransaction => ({
      id: `paint:inbox:${id}`, kind: 'paint-transaction', schemaVersion: 1, economyVersion: 1, sequence,
      timestamp: now, type: 'inbox-gift', sourceId: `inbox:${id}`, delta })
    const claim = vi.fn<() => Promise<PaintTransaction>>()
      .mockResolvedValueOnce(receipt('b4311ce9-984a-4f0a-9158-1e7b91a0b307', 2, { blue: 2 }))
      .mockResolvedValueOnce(receipt('b4311ce9-984a-4f0a-9158-1e7b91a0b308', 3, { blue: 1, silver: 1 }))
      .mockRejectedValueOnce(new Error('Network unavailable'))
    const read = vi.fn(async () => undefined)
    const list = vi.fn(async () => ({ items: gifts, unread: 3 }))
    const modal = createInboxModal({ list, claim, read, changed: vi.fn(), navigate: vi.fn(), current: () => true }, vi.fn())
    const all = modal.element.querySelector<HTMLButtonElement>('[data-action="inbox-read-all"]')
    await waitForUpdate(() => expect(all?.disabled).toBe(false))
    all?.click()
    await waitForUpdate(() => expect(modal.element.querySelector('.paint-reward-reveal')).not.toBeNull())
    expect(modal.element.textContent).toContain('+4 cans')
    expect(modal.element.querySelector('.paint-reward-card[data-paint-color="blue"]')?.textContent).toContain('×3')
    expect(modal.element.querySelector('.paint-reward-card[data-paint-color="silver"]')?.textContent).toContain('×1')
    expect(modal.element.textContent).toContain('Could not finish all messages')
    expect(read).toHaveBeenCalledTimes(2)
    modal.dispose()
  })

  it('discards late responses after closing', async () => {
    let resolve: (page: InboxPage) => void = () => undefined
    const list = () => new Promise<InboxPage>(done => { resolve = done })
    const changed = vi.fn()
    const modal = createInboxModal({ list, changed, read: vi.fn(), navigate: vi.fn(), current: () => true }, vi.fn())
    modal.dispose()
    resolve({ items: [message], unread: 1 })
    await Promise.resolve()
    expect(changed).not.toHaveBeenCalled()
  })
})

describe('actionable push destinations', () => {
  const revision = 'b'.repeat(64)
  const challenge: InboxMessage = { ...message, event: { kind: 'track-challenge', sender: 'Racer One', senderKey: 'c'.repeat(64),
    trackName: 'City Harbor', revision, targetTime: 84.382 } }

  it('opens the exact challenge directly using the authenticated message revision and updates unread', async () => {
    const list = vi.fn<() => Promise<InboxPage>>().mockResolvedValueOnce({ items: [challenge], unread: 1 })
      .mockResolvedValue({ items: [{ ...challenge, readAt: now + 1 }], unread: 0 })
    const read = vi.fn(async () => undefined)
    const openChallenge = vi.fn(async () => undefined)
    const changed = vi.fn()
    const modal = createInboxModal({ notification: { kind: 'track-challenge', id: challenge.id },
      list, read, openChallenge, changed, navigate: vi.fn(), current: () => true }, vi.fn())
    try {
      await waitForUpdate(() => expect(openChallenge).toHaveBeenCalledExactlyOnceWith(challenge.id, revision, expect.any(AbortSignal)))
      expect(read).toHaveBeenCalledExactlyOnceWith(challenge.id, expect.any(AbortSignal))
      expect(changed).toHaveBeenLastCalledWith(0)
      expect(list).toHaveBeenNthCalledWith(1, undefined, expect.any(AbortSignal))
      expect(modal.element.querySelector('.inbox-challenge-reveal')).toBeNull()
    } finally { modal.dispose() }
  })

  it('falls back to a fresh inbox when the challenge expired or was removed', async () => {
    const list = vi.fn<() => Promise<InboxPage>>().mockResolvedValue({ items: [message], unread: 1 })
    const openChallenge = vi.fn(async () => undefined)
    const modal = createInboxModal({ notification: { kind: 'track-challenge', id: challenge.id },
      list, read: vi.fn(), openChallenge, changed: vi.fn(), navigate: vi.fn(), current: () => true }, vi.fn())
    try {
      await waitForUpdate(() => expect(modal.element.textContent).toContain('This notification is no longer available.'))
      expect(list).toHaveBeenLastCalledWith(undefined, expect.any(AbortSignal))
      expect(openChallenge).not.toHaveBeenCalled()
      expect(modal.element.textContent).toContain('Quest reward received')
    } finally { modal.dispose() }
  })

  it('finds an old read challenge without replacing the latest inbox page', async () => {
    const newer = { ...message, id: `${now}:${'e'.repeat(64)}` }
    const list = vi.fn<() => Promise<InboxPage>>().mockResolvedValueOnce({ items: [newer], unread: 1, nextBefore: newer.id })
      .mockResolvedValue({ items: [{ ...challenge, readAt: now }], unread: 1 })
    const openChallenge = vi.fn(async () => { throw new Error('Unavailable') })
    const modal = createInboxModal({ notification: { kind: 'track-challenge', id: challenge.id },
      list, read: vi.fn(), openChallenge, changed: vi.fn(), navigate: vi.fn(), current: () => true }, vi.fn())
    try {
      await waitForUpdate(() => expect(modal.element.querySelector('.inbox-challenge-reveal')).not.toBeNull())
      expect(list).toHaveBeenLastCalledWith(`${now}:${'a'.repeat(63)}b`, expect.any(AbortSignal))
      modal.element.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.click()
      expect(modal.element.textContent).toContain('Quest reward received')
    } finally { modal.dispose() }
  })

  it('opens the Requests tab for the actual pending friend notification, without accepting it', async () => {
    const friend: InboxMessage = { ...message, event: { kind: 'friend-request', sender: 'Racer One', relationshipId: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307' } }
    const read = vi.fn(async () => undefined)
    const navigate = vi.fn()
    const resolveFriend = vi.fn(async () => undefined)
    const modal = createInboxModal({ notification: { kind: 'friend-request', id: friend.id },
      list: async () => ({ items: [friend], unread: 1 }), read, navigate, resolveFriend, changed: vi.fn(), current: () => true }, vi.fn())
    try {
      await waitForUpdate(() => expect(navigate).toHaveBeenCalledExactlyOnceWith({ kind: 'view-friends', requests: true }))
      expect(read).toHaveBeenCalledOnce()
      expect(resolveFriend).not.toHaveBeenCalled()
    } finally { modal.dispose() }
  })
})
