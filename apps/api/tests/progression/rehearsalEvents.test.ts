import { expect, it } from 'vitest'
import { CLAIM_GRACE_MS, eventEndsAt, type LiveEvent } from '../../../../src/domain/progression/liveChallenge.js'
import { createProgress, enrollRehearsalPass } from '../../src/progression/progress.js'
import { advanceRehearsalEvents, claimRehearsalEvent, rehearsalEventGrants, rehearsalEventStatus, type RehearsalEvents } from '../../src/progression/rehearsalEvents.js'
import type { RehearsalRun } from '../../src/progression/rehearsalStore.js'
import type { VerifiedActivity } from '../../src/progression/verifiedActivity.js'

const now = Date.UTC(2026, 11, 1)
const live: LiveEvent = { id: '12345678-1234-4234-8234-123456789abc', title: 'Red Fury', startsAt: now,
  challenge: { objective: 'win', car: 'red', target: 2, durationHours: 24, rewardColor: 'gold', rewardCount: 3 } }
const catalog = [{ id: 'winter-v1', title: 'Winter', startsAt: now, endsAt: now + 86_400_000,
  activity: 'win' as const, target: 2, outfitId: 'red:winter' }]
const context: RehearsalEvents = { catalog, events: [live] }
const activity: VerifiedActivity = { id: 'race-1', occurredAt: now, event: { kind: 'race', car: 'red', activities: ['finish', 'win'] } }

function run(): RehearsalRun {
  return { id: 'season-rehearsal:winter-legends-2026', kind: 'season-rehearsal', userId: 'owner',
    seasonId: 'winter-legends-2026', runId: 'run-1', expiresAt: now + 86_400_000,
    progress: enrollRehearsalPass(createProgress('owner', now)), transactions: [], activities: [] }
}

it('uses real event windows and matching activities for scoped outfits and live challenges', () => {
  const initial = run()
  const first = advanceRehearsalEvents(initial.progress, context, activity, now)
  const second = advanceRehearsalEvents(first, context, { ...activity, id: 'race-2' }, now + 1)
  expect(second.ownedOutfits).toContain('red:winter')
  expect(rehearsalEventStatus({ ...initial, progress: second }, context, now + 1)).toMatchObject({
    events: [{ id: 'winter-v1', count: 2, completed: true, owned: true }],
    liveEvents: [{ id: live.id, count: 2, claimed: false }],
  })
  expect(initial.progress.ownedOutfits).toEqual([])
  expect(advanceRehearsalEvents(initial.progress, context, { ...activity, occurredAt: now - 1 }, now)).toBe(initial.progress)
  const grants = rehearsalEventGrants(initial.progress, second, now, initial.runId)
  expect(grants).toMatchObject([{ sourceType: 'live-event', sourceId: 'seasonal-quest:winter-v1',
    seasonId: 'winter-legends-2026', isTest: true, testRunId: initial.runId, items: [{ kind: 'outfit', rewardId: 'red:winter', quantity: 1 }] }])
  expect(rehearsalEventGrants(second, second, now, initial.runId)).toEqual([])
})

it('claims exact paint once inside the real grace window and replays the scoped receipt', () => {
  const initial = run()
  let progress = advanceRehearsalEvents(initial.progress, context, activity, now)
  progress = advanceRehearsalEvents(progress, context, { ...activity, id: 'race-2' }, now + 1)
  const ready = { ...initial, progress }
  expect(() => claimRehearsalEvent(initial, live.id, [live], now)).toThrow('not complete')
  expect(() => claimRehearsalEvent(ready, live.id, [live], eventEndsAt(live) + CLAIM_GRACE_MS + 1)).toThrow('expired')
  expect(() => claimRehearsalEvent(ready, live.id, [], now)).toThrow('unavailable')
  const claimed = claimRehearsalEvent(ready, live.id, [live], eventEndsAt(live) + 1)
  expect(claimed.progress.ledger.inventory.gold).toBe(ready.progress.ledger.inventory.gold + 3)
  expect(claimed.transactions).toMatchObject([{ id: `paint:event:${live.id}`, type: 'live-event-reward', delta: { gold: 3 } }])
  expect(claimRehearsalEvent(claimed, live.id, [], eventEndsAt(live) + CLAIM_GRACE_MS + 1)).toBe(claimed)
  expect(ready.transactions).toEqual([])
})

it('rejects invalid IDs and a mismatched stored receipt', () => {
  const initial = run()
  expect(() => claimRehearsalEvent(initial, '../live', [live], now)).toThrow('Invalid')
  const transaction = { id: `paint:event:${live.id}`, sourceId: `event:${live.id}`, type: 'quest-reward' } as const
  const corrupt = { ...initial, transactions: [transaction] } as unknown as RehearsalRun
  expect(() => claimRehearsalEvent(corrupt, live.id, [live], now)).toThrow('mismatch')
})
