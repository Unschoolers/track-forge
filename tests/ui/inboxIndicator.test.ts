import type { GiftHistoryPage } from '@/domain/progression/giftWire'
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InboxIndicator } from '@/ui/components/inboxIndicator'
import type { CloudAccount } from '@/application/progression/cloudProgress'
import type { InboxPage } from '@/domain/progression/inbox'

const home = { mode: 'home', overlay: { type: 'none' } } as const
const race = { mode: 'race', overlay: { type: 'none' } } as const

function setup(gifts?: (cursor?: string, signal?: AbortSignal) => Promise<GiftHistoryPage>) {
  vi.useFakeTimers()
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  let account: CloudAccount = { userId: '123', inboxAllowed: true, progress: null }
  let epoch = 1
  const inbox = vi.fn<(_before?: string, _signal?: AbortSignal, _unreadOnly?: boolean) => Promise<InboxPage>>()
    .mockResolvedValue({ items: [], unread: 3 })
  const indicator = new InboxIndicator({ snapshot: () => account, accountEpoch: () => epoch, inbox, ...(gifts ? { gifts } : {}) }, vi.fn())
  indicator.mount()
  return { indicator, inbox, switchAccount: () => { account = { ...account, userId: '456' }; epoch++ } }
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('inbox badge refresh budget', () => {
  it('makes one badge-only request across repeated race finishes and lifecycle events, then refreshes when due', async () => {
    const { indicator, inbox } = setup()
    try {
      indicator.sync(home)
      await vi.advanceTimersByTimeAsync(0)
      expect(indicator.unread).toBe(3)
      expect(inbox).toHaveBeenCalledExactlyOnceWith(undefined, expect.any(AbortSignal), true)
      for (let i = 0; i < 10; i++) {
        indicator.sync(race)
        await vi.advanceTimersByTimeAsync(10_000)
        indicator.sync(home)
        window.dispatchEvent(new Event('online'))
        window.dispatchEvent(new Event('trackforge:resume'))
      }
      expect(inbox).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(200_000)
      expect(inbox).toHaveBeenCalledTimes(2)
      indicator.sync(race)
      await vi.advanceTimersByTimeAsync(300_000)
      expect(inbox).toHaveBeenCalledTimes(2)
      indicator.sync(home)
      expect(inbox).toHaveBeenCalledTimes(3)
    } finally { indicator.destroy() }
  })

  it('cancels stale work, retains the cooldown on navigation, and resets on account change', async () => {
    const { indicator, inbox, switchAccount } = setup()
    let resolveOld: (page: InboxPage) => void = () => { throw new Error('No pending request') }
    inbox.mockImplementationOnce(() => new Promise<InboxPage>(resolve => { resolveOld = resolve }))
    try {
      indicator.sync(home)
      const signal = inbox.mock.calls[0]?.[1]
      indicator.sync(race)
      expect(signal?.aborted).toBe(true)
      indicator.sync(home)
      expect(inbox).toHaveBeenCalledTimes(1)
      switchAccount()
      indicator.sync(home)
      expect(inbox).toHaveBeenCalledTimes(2)
      resolveOld({ items: [], unread: 8 })
      await vi.advanceTimersByTimeAsync(0)
      expect(indicator.unread).toBe(3)
    } finally { indicator.destroy() }
  })
})

describe('typed gift badge', () => {
  it('counts pending gifts independently of unread messages and refreshes after claims', async () => {
    const gifts = vi.fn<() => Promise<GiftHistoryPage>>()
      .mockResolvedValueOnce({ items: [], pendingCount: 42, nextCursor: 'next' })
      .mockResolvedValue({ items: [], pendingCount: 0 })
    const { indicator } = setup(gifts)
    try {
      indicator.sync(home)
      await vi.advanceTimersByTimeAsync(0)
      expect(indicator.unread).toBe(45)
      indicator.setUnread(2)
      expect(indicator.unread).toBe(44)
      indicator.invalidateGifts()
      await vi.advanceTimersByTimeAsync(0)
      expect(indicator.unread).toBe(3)
      expect(gifts).toHaveBeenCalledTimes(2)
    } finally { indicator.destroy() }
  })
})

it('refreshes on actual app resume and a notification tap without waiting five minutes', async () => {
  const { indicator, inbox } = setup()
  try {
    indicator.sync(home)
    await vi.advanceTimersByTimeAsync(0)
    window.dispatchEvent(new Event('trackforge:pause'))
    inbox.mockResolvedValue({ items: [], unread: 5 })
    window.dispatchEvent(new Event('trackforge:resume'))
    await vi.advanceTimersByTimeAsync(0)
    expect(indicator.unread).toBe(5)
    expect(inbox).toHaveBeenCalledTimes(2)
    indicator.sync({ mode: 'home', overlay: { type: 'cup', view: 'weekly' } })
    inbox.mockResolvedValue({ items: [], unread: 6 })
    window.dispatchEvent(new Event('trackforge:notification-refresh'))
    await vi.advanceTimersByTimeAsync(0)
    expect(indicator.unread).toBe(6)
    expect(inbox).toHaveBeenCalledTimes(3)
  } finally { indicator.destroy() }
})

it('defers a tapped notification refresh during a race until Home', async () => {
  const { indicator, inbox } = setup()
  try {
    indicator.sync(home)
    await vi.advanceTimersByTimeAsync(0)
    indicator.sync(race)
    window.dispatchEvent(new Event('trackforge:notification-refresh'))
    await vi.advanceTimersByTimeAsync(0)
    expect(inbox).toHaveBeenCalledTimes(1)
    indicator.sync(home)
    await vi.advanceTimersByTimeAsync(0)
    expect(inbox).toHaveBeenCalledTimes(2)
  } finally { indicator.destroy() }
})
