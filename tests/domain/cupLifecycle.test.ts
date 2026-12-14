import { expect, it } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { planEarlyCupAdvance } from '@/domain/race/cupEarlyAdvance'
import { abortCupAdvance, commitCupAdvance, decodeCupLifecycle, newCupLifecycle, releaseCupWriter, reserveCupAdvance, reserveCupWriter } from '@/domain/race/cupLifecycle'

const week = WEEKLY_CUP_START + 14
const previous = { revision: 'a'.repeat(64), snapshot: weeklyCup(week) }
const next = { revision: 'b'.repeat(64), snapshot: weeklyCup(week + 7) }
const token = 'c'.repeat(32)
const writer = { token: 'd'.repeat(32), week, purpose: 'score' as const }
const plan = planEarlyCupAdvance(previous, next, previous.snapshot.startsAt + 1000)!

it('cannot reserve closure until all result and schedule writers are released', () => {
  const initial = newCupLifecycle(week)
  const scoring = reserveCupWriter(initial, writer)!
  const scheduling = reserveCupWriter(scoring, { token: 'e'.repeat(32), week: week + 7, purpose: 'schedule' })!
  expect(reserveCupAdvance(scheduling, token)).toBeUndefined()
  expect(reserveCupAdvance(releaseCupWriter(scheduling, writer.token), token)).toBeUndefined()
  const drained = releaseCupWriter(releaseCupWriter(scheduling, writer.token), 'e'.repeat(32))
  const reserved = reserveCupAdvance(drained, token)!
  expect(reserveCupWriter(reserved, writer)).toBeUndefined()
  expect(abortCupAdvance(reserved, 'f'.repeat(32))).toBeUndefined()
  expect(abortCupAdvance(reserved, token)).toEqual(initial)
})

it('commits both windows together and permits only successor scores afterwards', () => {
  const reserved = reserveCupAdvance(newCupLifecycle(week), token)!
  const closed = commitCupAdvance(reserved, token, plan)!
  expect(closed.committed?.plan).toEqual(plan)
  expect(decodeCupLifecycle(JSON.parse(JSON.stringify(closed)))).toEqual(closed)
  expect(reserveCupWriter(closed, writer)).toBeUndefined()
  expect(reserveCupWriter(closed, { ...writer, week: week + 7, purpose: 'schedule' })).toBeUndefined()
  const racing = reserveCupWriter(closed, { ...writer, week: week + 7 })!
  expect(racing.writers).toHaveLength(1)
  expect(commitCupAdvance(racing, token, plan)).toBe(racing)
  expect(commitCupAdvance(racing, 'f'.repeat(32), plan)).toBeUndefined()
  expect(abortCupAdvance(closed, token)).toBeUndefined()
})

it('rejects corrupted persisted state and mismatched intervals', () => {
  const initial = newCupLifecycle(week)
  const reserved = reserveCupAdvance(initial, token)!
  expect(commitCupAdvance(reserved, token, { ...plan, next: { ...plan.next, endsAt: plan.next.endsAt + 1 } })).toBeUndefined()
  expect(decodeCupLifecycle({ ...reserved, writers: [writer] })).toBeUndefined()
  expect(decodeCupLifecycle({ ...initial, writers: [writer, writer] })).toBeUndefined()
  expect(decodeCupLifecycle({ ...initial, committed: { token, plan: { ...plan, previous: { ...plan.previous, endsAt: plan.previous.endsAt + 1 } } } })).toBeUndefined()
})
