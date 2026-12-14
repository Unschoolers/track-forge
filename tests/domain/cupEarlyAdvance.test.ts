import { expect, it } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { cupSnapshotRevisionPayload } from '@/domain/race/weeklyCupConfiguration'
import { cupScheduleContains, planEarlyCupAdvance } from '@/domain/race/cupEarlyAdvance'

const current = { revision: 'a'.repeat(64), snapshot: weeklyCup(WEEKLY_CUP_START + 14) }
const next = { revision: 'b'.repeat(64), snapshot: { ...weeklyCup(current.snapshot.week + 7), title: 'Green Monster' } }
const cutoff = current.snapshot.startsAt + 86400000

it('advances the next identity immediately while retaining its original end and both practiced rulesets', () => {
  const payload = cupSnapshotRevisionPayload(next.snapshot)
  const plan = planEarlyCupAdvance(current, next, cutoff)
  expect(plan).toEqual({ schemaVersion: 1,
    previous: { week: current.snapshot.week, revision: current.revision, startsAt: current.snapshot.startsAt, endsAt: cutoff },
    next: { week: next.snapshot.week, revision: next.revision, startsAt: cutoff, endsAt: next.snapshot.endsAt } })
  expect(cupSnapshotRevisionPayload(next.snapshot)).toBe(payload)
  expect(next.snapshot.startsAt).toBe(current.snapshot.endsAt)
})

it('admits exactly one event at the cutoff and does not extend the next Cup past its original end', () => {
  const plan = planEarlyCupAdvance(current, next, cutoff)
  if (!plan) throw new Error('Expected valid advance')
  expect(cupScheduleContains(plan.previous, cutoff - 1)).toBe(true)
  expect(cupScheduleContains(plan.next, cutoff - 1)).toBe(false)
  expect(cupScheduleContains(plan.previous, cutoff)).toBe(false)
  expect(cupScheduleContains(plan.next, cutoff)).toBe(true)
  expect(cupScheduleContains(plan.next, next.snapshot.endsAt)).toBe(false)
})

it('rejects skipped weeks, mismatched revisions and non-early or invalid cutoff times', () => {
  expect(planEarlyCupAdvance(current, { ...next, snapshot: weeklyCup(next.snapshot.week + 7) }, cutoff)).toBeUndefined()
  expect(planEarlyCupAdvance(current, { ...next, revision: 'invalid' }, cutoff)).toBeUndefined()
  for (const now of [NaN, cutoff + 0.5, current.snapshot.startsAt, current.snapshot.endsAt, next.snapshot.endsAt])
    expect(planEarlyCupAdvance(current, next, now)).toBeUndefined()
})
