// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { InboxIndicator } from '@/ui/components/inboxIndicator'
import type { CloudAccount } from '@/application/progression/cloudProgress'
import type { InboxBadge } from '@/domain/progression/inbox'

const home = { mode: 'home', overlay: { type: 'none' } } as const
const race = { mode: 'race', overlay: { type: 'none' } } as const

function setup() {
  vi.useFakeTimers()
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  let account: CloudAccount = { userId: '123', inboxAllowed: true, friendsAllowed: true, progress: null }
  let epoch = 1
  const inboxBadge = vi.fn<(_signal?: AbortSignal) => Promise<InboxBadge>>().mockResolvedValue({ unread: 3 })
  const changed = vi.fn<(unread: number, pendingFriends: number) => void>()
  const indicator = new InboxIndicator({ snapshot: () => account, accountEpoch: () => epoch, inboxBadge }, changed)
  indicator.mount()
  return { indicator, inboxBadge, changed, switchAccount: (userId: string) => { account = { ...account, userId }; epoch++ } }
}

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('inbox badge refresh budget', () => {
  it('makes one badge-only request across repeated race finishes and lifecycle events, then refreshes when due', async () => {
    const { indicator, inboxBadge } = setup()
    try {
      indicator.sync(home)
      await vi.advanceTimersByTimeAsync(0)
      expect(indicator.unread).toBe(3)
      expect(inboxBadge).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal))
      for (let i = 0; i < 10; i++) {
        indicator.sync(race)
        await vi.advanceTimersByTimeAsync(10_000)
        indicator.sync(home)
        window.dispatchEvent(new Event('online'))
        window.dispatchEvent(new Event('trackforge:resume'))
      }
      expect(inboxBadge).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(200_000)
      expect(inboxBadge).toHaveBeenCalledTimes(2)
      indicator.sync(race)
      await vi.advanceTimersByTimeAsync(300_000)
      expect(inboxBadge).toHaveBeenCalledTimes(2)
      indicator.sync(home)
      expect(inboxBadge).toHaveBeenCalledTimes(3)
    } finally { indicator.destroy() }
  })

  it.each(['123', '456'])('retains the navigation cooldown and rejects stale results from a previous generation for owner %s', async userId => {
    const { indicator, inboxBadge, switchAccount } = setup()
    let resolveOld: (page: InboxBadge) => void = () => { throw new Error('No pending request') }
    inboxBadge.mockImplementationOnce(() => new Promise<InboxBadge>(resolve => { resolveOld = resolve }))
    try {
      indicator.sync(home)
      const signal = inboxBadge.mock.calls[0]?.[0]
      indicator.sync(race)
      expect(signal?.aborted).toBe(true)
      indicator.sync(home)
      expect(inboxBadge).toHaveBeenCalledTimes(1)
      switchAccount(userId)
      indicator.sync(home)
      expect(inboxBadge).toHaveBeenCalledTimes(2)
      resolveOld({ unread: 8, pendingGiftCount: 42, pendingFriendCount: 8 })
      await vi.advanceTimersByTimeAsync(0)
      expect(indicator.unread).toBe(3)
      expect(indicator.pendingFriends).toBe(0)
    } finally { indicator.destroy() }
  })
})

it('combines all counts in one refresh and retains each count while its source is unavailable', async () => {
  const { indicator, inboxBadge, changed } = setup()
  inboxBadge.mockResolvedValueOnce({ unread: 3, pendingGiftCount: 42, pendingFriendCount: 4 })
    .mockResolvedValueOnce({ pendingGiftCount: 40 })
    .mockResolvedValueOnce({ unread: 8 })
    .mockResolvedValueOnce({ unread: 3, pendingGiftCount: 0, pendingFriendCount: 0 })
  try {
    indicator.sync(home)
    await vi.advanceTimersByTimeAsync(0)
    expect(indicator.unread).toBe(45)
    expect(indicator.pendingFriends).toBe(4)
    expect(changed).toHaveBeenLastCalledWith(45, 4)
    expect(inboxBadge).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal))
    indicator.setUnread(2)
    expect(indicator.unread).toBe(44)
    expect(indicator.pendingFriends).toBe(4)
    indicator.invalidateGifts()
    await vi.advanceTimersByTimeAsync(0)
    expect(indicator.unread).toBe(42)
    expect(indicator.pendingFriends).toBe(4)
    indicator.invalidateGifts()
    await vi.advanceTimersByTimeAsync(0)
    expect(indicator.unread).toBe(48)
    expect(indicator.pendingFriends).toBe(4)
    indicator.invalidateGifts()
    await vi.advanceTimersByTimeAsync(0)
    expect(indicator.unread).toBe(3)
    expect(indicator.pendingFriends).toBe(0)
    expect(changed).toHaveBeenLastCalledWith(3, 0)
    expect(inboxBadge).toHaveBeenCalledTimes(4)
  } finally { indicator.destroy() }
})

it('refreshes on actual app resume and a notification tap without waiting five minutes', async () => {
  const { indicator, inboxBadge } = setup()
  try {
    indicator.sync(home)
    await vi.advanceTimersByTimeAsync(0)
    window.dispatchEvent(new Event('trackforge:pause'))
    inboxBadge.mockResolvedValue({ unread: 5 })
    window.dispatchEvent(new Event('trackforge:resume'))
    await vi.advanceTimersByTimeAsync(0)
    expect(indicator.unread).toBe(5)
    expect(inboxBadge).toHaveBeenCalledTimes(2)
    indicator.sync({ mode: 'home', overlay: { type: 'cup', view: 'weekly' } })
    inboxBadge.mockResolvedValue({ unread: 6 })
    window.dispatchEvent(new Event('trackforge:notification-refresh'))
    await vi.advanceTimersByTimeAsync(0)
    expect(indicator.unread).toBe(6)
    expect(inboxBadge).toHaveBeenCalledTimes(3)
  } finally { indicator.destroy() }
})

it('defers a tapped notification refresh during a race until Home', async () => {
  const { indicator, inboxBadge } = setup()
  try {
    indicator.sync(home)
    await vi.advanceTimersByTimeAsync(0)
    indicator.sync(race)
    window.dispatchEvent(new Event('trackforge:notification-refresh'))
    await vi.advanceTimersByTimeAsync(0)
    expect(inboxBadge).toHaveBeenCalledTimes(1)
    indicator.sync(home)
    await vi.advanceTimersByTimeAsync(0)
    expect(inboxBadge).toHaveBeenCalledTimes(2)
  } finally { indicator.destroy() }
})

it('clears both Home shortcuts on an account switch before the next result', async () => {
  const { indicator, inboxBadge, changed, switchAccount } = setup()
  inboxBadge.mockResolvedValueOnce({ unread: 5, pendingGiftCount: 2, pendingFriendCount: 4 })
  try {
    indicator.sync(home)
    await vi.advanceTimersByTimeAsync(0)
    expect(changed).toHaveBeenLastCalledWith(7, 4)
    switchAccount('456')
    indicator.sync(home)
    expect(indicator.unread).toBe(0)
    expect(indicator.pendingFriends).toBe(0)
    expect(changed).toHaveBeenLastCalledWith(0, 0)
    await vi.advanceTimersByTimeAsync(0)
    expect(changed).toHaveBeenLastCalledWith(3, 0)
    expect(inboxBadge).toHaveBeenCalledTimes(2)
  } finally { indicator.destroy() }
})

it('updates pending requests from the full Friends list without another server read', async () => {
  const { indicator, inboxBadge, changed } = setup()
  inboxBadge.mockResolvedValueOnce({ unread: 3, pendingGiftCount: 5, pendingFriendCount: 2 })
  try {
    indicator.sync(home)
    await vi.advanceTimersByTimeAsync(0)
    indicator.sync({ mode: 'home', overlay: { type: 'friends', requests: true } })
    indicator.setPendingFriends(0)
    expect(indicator.pendingFriends).toBe(0)
    expect(indicator.unread).toBe(8)
    expect(changed).toHaveBeenLastCalledWith(8, 0)
    indicator.sync(home)
    await vi.advanceTimersByTimeAsync(0)
    expect(inboxBadge).toHaveBeenCalledTimes(1)
    expect(indicator.pendingFriends).toBe(0)
  } finally { indicator.destroy() }
})
