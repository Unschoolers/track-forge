import { afterEach, describe, expect, it, vi } from 'vitest'
import { PushTapNavigation } from '@/application/progression/pushTapNavigation'
import type { CloudAccount } from '@/application/progression/cloudProgress'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { winterSeason } from '@/domain/progression/seasonDefinition'
import { WEEKLY_CUP_START } from '@/domain/race/weeklyEvents'
import { decodePushNotificationTap } from '@/domain/notifications/pushNotificationTap'
import { inboxCursorAfter } from '@/domain/progression/inboxChallengeOrigin'

const targetId = `1800000000000:${'a'.repeat(64)}`
const owner = 'player-one'
const social = { type: 'challenge.received', targetId, recipientId: owner }

function fixture() {
  let ready = true
  let epoch = 1
  let account: CloudAccount = { userId: owner, accountKind: 'registered', progress: null, inboxAllowed: true,
    trackChallengesAllowed: true, friendsAllowed: true }
  const dispatch = vi.fn()
  const refreshInbox = vi.fn()
  const cup = vi.fn<() => Promise<WeeklyCupConfiguration>>()
  const refresh = vi.fn(async () => account)
  const router = new PushTapNavigation({
    cloud: { snapshot: () => account, accountEpoch: () => epoch, currentWeeklyCupConfiguration: cup, refresh },
    ready: () => ready, dispatch, refreshInbox,
  })
  return { router, dispatch, refreshInbox, cup, refresh, setReady: (value: boolean) => { ready = value },
    switchAccount: () => { account = { ...account, userId: 'player-two' }; epoch++ },
    setAccount: (value: Partial<CloudAccount>) => { account = { ...account, ...value } } }
}

afterEach(() => vi.restoreAllMocks())

describe('notification tap navigation', () => {
  it.each([
    [social, { type: 'open-inbox', notification: { kind: 'track-challenge', id: targetId, owner, epoch: 1 } }],
    [{ ...social, type: 'friend_request.received' }, { type: 'open-inbox', notification: { kind: 'friend-request', id: targetId, owner, epoch: 1 } }],
    [{ type: 'manual' }, { type: 'open-inbox' }],
    [{ ...social, targetId: 'https://untrusted.example/' }, { type: 'open-inbox' }],
    [{ type: 'challenge.received', targetId }, { type: 'open-inbox' }],
  ])('resolves the allowlisted destination and refreshes once', async (tap, command) => {
    const { router, dispatch, refreshInbox } = fixture()
    router.receive(tap)
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledExactlyOnceWith(command))
    expect(refreshInbox).toHaveBeenCalledOnce()
    router.flush()
    expect(dispatch).toHaveBeenCalledOnce()
  })

  it('defers navigation during a race or startup and uses the latest tap', async () => {
    const { router, dispatch, setReady } = fixture()
    setReady(false)
    router.receive({ type: 'manual' })
    router.receive(social)
    expect(dispatch).not.toHaveBeenCalled()
    setReady(true)
    router.flush()
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledExactlyOnceWith({
      type: 'open-inbox', notification: { kind: 'track-challenge', id: targetId, owner, epoch: 1 },
    }))
  })

  it('never opens a private challenge for a different account', async () => {
    const { router, dispatch, setReady, switchAccount } = fixture()
    setReady(false)
    router.receive(social)
    switchAccount()
    setReady(true)
    router.flush()
    await Promise.resolve()
    expect(dispatch).not.toHaveBeenCalled()
    expect(router.hasPending).toBe(false)
  })

  it.each(['cup.started', 'cup.ending'])('opens only the still-active notified Cup for %s', async type => {
    const { router, dispatch, cup } = fixture()
    const week = WEEKLY_CUP_START
    cup.mockResolvedValue({ snapshot: { week, startsAt: Date.now() - 1000, endsAt: Date.now() + 1000 } } as WeeklyCupConfiguration)
    router.receive({ type, targetId: String(week) })
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'open-cup', view: 'weekly' }))
    dispatch.mockClear()
    router.receive({ type, targetId: String(week + 7) })
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'open-inbox' }))
  })

  it('opens the active season, not a previous season', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(winterSeason.startsAt + 1000)
    const { router, dispatch, refresh } = fixture()
    router.receive({ type: 'season.started', targetId: winterSeason.id })
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'open-forge-pass' }))
    dispatch.mockClear()
    router.receive({ type: 'season.started', targetId: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307' })
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'open-inbox' }))
    expect(refresh).toHaveBeenCalledOnce()
  })

  it('ignores late Cup responses when the player leaves Home', async () => {
    const { router, dispatch, cup, setReady } = fixture()
    const week = WEEKLY_CUP_START
    let finish: (configuration: WeeklyCupConfiguration) => void = () => undefined
    const configuration = { snapshot: { week, startsAt: Date.now() - 1000, endsAt: Date.now() + 1000 } } as WeeklyCupConfiguration
    cup.mockImplementationOnce(() => new Promise(resolve => { finish = resolve })).mockResolvedValue(configuration)
    router.receive({ type: 'cup.started', targetId: String(week) })
    setReady(false)
    router.flush()
    finish(configuration)
    await Promise.resolve()
    await Promise.resolve()
    expect(dispatch).not.toHaveBeenCalled()
    setReady(true)
    router.flush()
    await vi.waitFor(() => expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'open-cup', view: 'weekly' }))
  })

  it('rejects arbitrary types and malformed owners, and normalizes malformed destinations', () => {
    expect(decodePushNotificationTap({ type: 'open-url', targetId: 'https://example.com' })).toBeUndefined()
    expect(decodePushNotificationTap({ ...social, recipientId: '' })).toBeUndefined()
    expect(decodePushNotificationTap({ type: 'cup.started', targetId: `0${WEEKLY_CUP_START}` })).toEqual({ type: 'cup.started' })
  })

  it('locates a message with the existing exclusive inbox cursor, including rollover', () => {
    expect(inboxCursorAfter(targetId)).toBe(`1800000000000:${'a'.repeat(63)}b`)
    expect(inboxCursorAfter(`1800000000000:${'f'.repeat(64)}`)).toBe(`1800000000001:${'0'.repeat(64)}`)
  })
})
