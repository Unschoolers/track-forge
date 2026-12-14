import { requireFixture } from '../fixtures/requireFixture'
import { expect, it } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { planEarlyCupAdvance } from '@/domain/race/cupEarlyAdvance'
import { abortCupAdvance, beginCupWriter, CUP_PREWRITE_TIMEOUT_MS, reapUnstartedCupWriters, commitCupAdvance, decodeCupLifecycle, newCupLifecycle, releaseCupWriter, reserveCupAdvance, reserveCupWriter } from '@/domain/race/cupLifecycle'

const week = WEEKLY_CUP_START + 14
const previous = { revision: 'a'.repeat(64), snapshot: weeklyCup(week) }
const next = { revision: 'b'.repeat(64), snapshot: weeklyCup(week + 7) }
const token = 'c'.repeat(32)
const writer = { token: 'd'.repeat(32), week, purpose: 'score' as const }
const plan = requireFixture(planEarlyCupAdvance(previous, next, previous.snapshot.startsAt + 1000))

it('cannot reserve closure until all result and schedule writers are released', () => {
  const initial = newCupLifecycle(week)
  const scoring = requireFixture(reserveCupWriter(initial, writer))
  const scheduling = requireFixture(reserveCupWriter(scoring, { token: 'e'.repeat(32), week: week + 7, purpose: 'schedule' }))
  expect(reserveCupAdvance(scheduling, token)).toBeUndefined()
  expect(reserveCupAdvance(releaseCupWriter(scheduling, writer.token), token)).toBeUndefined()
  const drained = releaseCupWriter(releaseCupWriter(scheduling, writer.token), 'e'.repeat(32))
  const reserved = requireFixture(reserveCupAdvance(drained, token))
  expect(reserveCupWriter(reserved, writer)).toBeUndefined()
  expect(abortCupAdvance(reserved, 'f'.repeat(32))).toBeUndefined()
  expect(abortCupAdvance(reserved, token)).toEqual(initial)
})

it('commits both windows together and permits only successor scores afterwards', () => {
  const reserved = requireFixture(reserveCupAdvance(newCupLifecycle(week), token))
  const closed = requireFixture(commitCupAdvance(reserved, token, plan))
  expect(closed.committed?.plan).toEqual(plan)
  expect(decodeCupLifecycle(JSON.parse(JSON.stringify(closed)))).toEqual(closed)
  expect(reserveCupWriter(closed, writer)).toBeUndefined()
  expect(reserveCupWriter(closed, { ...writer, week: week + 7, purpose: 'schedule' })).toBeUndefined()
  const racing = requireFixture(reserveCupWriter(closed, { ...writer, week: week + 7 }))
  expect(racing.writers).toHaveLength(1)
  expect(commitCupAdvance(racing, token, plan)).toBe(racing)
  expect(commitCupAdvance(racing, 'f'.repeat(32), plan)).toBeUndefined()
  expect(abortCupAdvance(closed, token)).toBeUndefined()
})

it('rejects corrupted persisted state and mismatched intervals', () => {
  const initial = newCupLifecycle(week)
  const reserved = requireFixture(reserveCupAdvance(initial, token))
  expect(commitCupAdvance(reserved, token, { ...plan, next: { ...plan.next, endsAt: plan.next.endsAt + 1 } })).toBeUndefined()
  expect(decodeCupLifecycle({ ...reserved, writers: [writer] })).toBeUndefined()
  expect(decodeCupLifecycle({ ...initial, writers: [writer, writer] })).toBeUndefined()
  expect(decodeCupLifecycle({ ...initial, committed: { token, plan: { ...plan, previous: { ...plan.previous, endsAt: plan.previous.endsAt + 1 } } } })).toBeUndefined()
})

it('only reclaims abandoned reservations which never began remote mutation', () => {
  const now = previous.snapshot.startsAt + 1000
  const pending = requireFixture(reserveCupWriter(newCupLifecycle(week), { ...writer, reservedAt: now }))
  const started = requireFixture(beginCupWriter(pending, writer.token))
  expect(decodeCupLifecycle(JSON.parse(JSON.stringify(started)))).toEqual(started)
  expect(reapUnstartedCupWriters(pending, now + CUP_PREWRITE_TIMEOUT_MS - 1)).toBe(pending)
  const reclaimed = reapUnstartedCupWriters(pending, now + CUP_PREWRITE_TIMEOUT_MS)
  expect(reclaimed.writers).toEqual([])
  expect(beginCupWriter(reclaimed, writer.token)).toBeUndefined()
  expect(reapUnstartedCupWriters(started, now + CUP_PREWRITE_TIMEOUT_MS)).toBe(started)
  const legacy = requireFixture(reserveCupWriter(newCupLifecycle(week), writer))
  expect(reapUnstartedCupWriters(legacy, now + CUP_PREWRITE_TIMEOUT_MS)).toBe(legacy)
})
