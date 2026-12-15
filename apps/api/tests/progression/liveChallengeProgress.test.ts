import { expect, it } from 'vitest'
import { createProgress } from '../../src/progression/progress.js'
import { advanceLiveEventProgress, claimLiveEvent, liveEventStatus } from '../../src/progression/liveChallengeProgress.js'
import type { LiveEvent } from '../../../../src/domain/progression/liveChallenge.js'
import type { VerifiedActivity } from '../../src/progression/verifiedActivity.js'

const startsAt = Date.UTC(2026, 11, 10)
const event: LiveEvent = {
  id: 'announcement:winter-race', title: 'Winter Race', startsAt,
  challenge: { objective: 'win', car: 'blue', target: 2, durationHours: 24, rewardColor: 'violet', rewardCount: 7 },
}
const activity = (id: string, occurredAt: number, car: 'blue' | 'red', activities: readonly ('finish' | 'win')[] = ['finish', 'win']): VerifiedActivity => ({
  id, occurredAt, event: { kind: 'race', car, activities },
})

it('increments only an eligible matching race and caps at the event target', () => {
  const player = createProgress('user', startsAt)
  expect(advanceLiveEventProgress(player, [event], activity('wrong-car', startsAt, 'red'), startsAt)).toBe(player)
  expect(advanceLiveEventProgress(player, [event], activity('loss', startsAt, 'blue', ['finish']), startsAt)).toBe(player)
  const first = advanceLiveEventProgress(player, [event], activity('win-1', startsAt, 'blue'), startsAt)
  expect(liveEventStatus(first, [event])).toMatchObject([{ count: 1, claimed: false }])
  const second = advanceLiveEventProgress(first, [event], activity('win-2', startsAt + 1, 'blue'), startsAt + 1)
  expect(liveEventStatus(second, [event])).toMatchObject([{ count: 2, claimed: false }])
  const capped = advanceLiveEventProgress(second, [event], activity('win-3', startsAt + 2, 'blue'), startsAt + 2)
  expect(capped).toBe(second)
})

it('requires both client activity time and server receipt time inside the event window', () => {
  const player = createProgress('user', startsAt)
  const end = startsAt + 24 * 60 * 60 * 1000
  expect(advanceLiveEventProgress(player, [event], activity('before', startsAt - 1, 'blue'), startsAt)).toBe(player)
  expect(advanceLiveEventProgress(player, [event], activity('late', end, 'blue'), end - 1)).toBe(player)
  expect(advanceLiveEventProgress(player, [event], activity('received-late', end - 1, 'blue'), end)).toBe(player)
})

it('grants only the configured paint color and amount once', () => {
  const player = createProgress('user', startsAt)
  const complete = advanceLiveEventProgress(player, [event],
    activity('win-1', startsAt, 'blue'), startsAt)
  const done = advanceLiveEventProgress(complete, [event],
    activity('win-2', startsAt + 1, 'blue'), startsAt + 1)
  const claimed = claimLiveEvent(done, event)
  expect(claimed.ledger.inventory.violet).toBe(done.ledger.inventory.violet + 7)
  expect(claimed.ledger.balance).toBe(done.ledger.balance + 7)
  expect(liveEventStatus(claimed, [event])).toMatchObject([{ count: 2, claimed: true }])
  expect(claimLiveEvent(claimed, event)).toBe(claimed)
  expect(() => claimLiveEvent(player, event)).toThrow(/not complete/i)
})
