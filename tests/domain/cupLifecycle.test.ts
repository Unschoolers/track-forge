import { requireFixture } from '../fixtures/requireFixture'
import { expect, it } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '@/domain/race/cupLeaderboard'
import { planEarlyCupAdvance } from '@/domain/race/cupEarlyAdvance'
import { validFrozenCupTimes, advanceVerifiedCup, beginCupFinalization, commitCupFinalization, reserveCupProofWriter, resolveCupProofWriter, abortCupAdvance, beginCupWriter, CUP_PREWRITE_TIMEOUT_MS, reapUnstartedCupWriters, commitCupAdvance, decodeCupLifecycle, newCupLifecycle, releaseCupWriter, reserveCupAdvance, reserveCupWriter } from '@/domain/race/cupLifecycle'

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


const identity = { week, revision: previous.revision, endsAt: previous.snapshot.endsAt }
const proof = { userId: '123', jobId: '1'.repeat(64), revision: identity.revision,
  fingerprint: '2'.repeat(64), receivedAt: identity.endsAt - 1 }

it('preserves the exact admitted proof past cutoff and never admits a new one afterwards', () => {
  const initial = newCupLifecycle(week)
  expect(reserveCupProofWriter(initial, token, proof, identity, identity.endsAt)).toBeUndefined()
  const admitted = requireFixture(reserveCupProofWriter(initial, token, proof, identity, proof.receivedAt))
  expect(decodeCupLifecycle(JSON.parse(JSON.stringify(admitted)))).toEqual(admitted)
  const closing = requireFixture(beginCupFinalization(admitted, identity, identity.endsAt))
  expect(reapUnstartedCupWriters(closing, identity.endsAt + CUP_PREWRITE_TIMEOUT_MS)).toBe(closing)
  expect(reserveCupProofWriter(closing, token, proof, identity, identity.endsAt + 1)).toBe(closing)
  expect(reserveCupProofWriter(closing, token, { ...proof, fingerprint: '3'.repeat(64) }, identity, identity.endsAt + 1)).toBeUndefined()
  expect(reserveCupProofWriter(closing, 'f'.repeat(32), proof, identity, identity.endsAt + 1)).toBeUndefined()
  expect(releaseCupWriter.bind(null, closing, token)).toThrow('durable terminal')
  expect(commitCupFinalization(closing, identity, [100])).toBeUndefined()
  expect(resolveCupProofWriter(closing, token, { ...proof, userId: '456' })).toBeUndefined()
  const drained = requireFixture(resolveCupProofWriter(closing, token, proof))
  const closed = requireFixture(commitCupFinalization(drained, identity, [100, 200]))
  expect(closed.finalization?.frozenTimes).toEqual([100, 200])
  expect(commitCupFinalization(closed, identity, [999])).toBe(closed)
  expect(reserveCupWriter(closed, writer)).toBeUndefined()
  expect(reserveCupWriter(closed, { ...writer, week: week + 7, purpose: 'schedule' })).toBeDefined()
})

it('rejects early closure and invalid persisted proof or finalization identities', () => {
  const initial = newCupLifecycle(week)
  expect(beginCupFinalization(initial, identity, identity.endsAt - 1)).toBeUndefined()
  const admitted = requireFixture(reserveCupProofWriter(initial, token, proof, identity, proof.receivedAt))
  expect(reserveCupAdvance(admitted, 'e'.repeat(32))).toBeUndefined()
  expect(beginCupFinalization(admitted, { ...identity, revision: 'f'.repeat(64) }, identity.endsAt)).toBeUndefined()
  expect(decodeCupLifecycle({ ...admitted, finalization: { ...identity, frozenTimes: [] } })).toBeUndefined()
  expect(decodeCupLifecycle({ ...admitted, writers: [{ ...requireFixture(admitted.writers[0]), writing: false }] })).toBeUndefined()
})


it('opens the successor at early cutoff while preserving only exact accepted previous proofs', () => {
  const initial = newCupLifecycle(week)
  const accepted = { ...proof, receivedAt: plan.previous.endsAt - 1 }
  const admitted = requireFixture(reserveCupProofWriter(initial, writer.token, accepted, identity, accepted.receivedAt))
  const closed = requireFixture(advanceVerifiedCup(admitted, token, plan))
  expect(closed.committed).toEqual({ token, plan, verifiedPending: true })
  expect(decodeCupLifecycle(JSON.parse(JSON.stringify(closed)))).toEqual(closed)
  expect(reserveCupProofWriter(closed, writer.token, accepted, plan.previous, plan.previous.endsAt)).toBe(closed)
  expect(reserveCupProofWriter(closed, 'f'.repeat(32), { ...accepted, jobId: '3'.repeat(64) }, identity, plan.previous.endsAt)).toBeUndefined()
  expect(commitCupFinalization(closed, plan.previous, [100])).toBeUndefined()
  const successor = requireFixture(reserveCupWriter(closed, { ...writer, token: 'e'.repeat(32), week: week + 7 }))
  const drained = requireFixture(resolveCupProofWriter(successor, writer.token, accepted))
  const frozen = requireFixture(commitCupFinalization(drained, plan.previous, [100, 200]))
  expect(frozen.committed).toEqual({ token, plan, frozenTimes: [100, 200] })
  expect(frozen.writers).toEqual(successor.writers.filter(value => value.week !== week))
  expect(commitCupFinalization(frozen, plan.previous, [999])).toBe(frozen)
  expect(decodeCupLifecycle({ ...frozen, writers: closed.writers })).toBeUndefined()
})

it('refuses verified early advance while a schedule writer or a mismatched proof is present', () => {
  const initial = newCupLifecycle(week)
  const scheduling = requireFixture(reserveCupWriter(initial, { ...writer, purpose: 'schedule' }))
  expect(advanceVerifiedCup(scheduling, token, plan)).toBeUndefined()
  const late = { ...proof, receivedAt: plan.previous.endsAt }
  const admitted = requireFixture(reserveCupProofWriter(initial, writer.token, late, identity, late.receivedAt))
  expect(advanceVerifiedCup(admitted, token, plan)).toBeUndefined()
})

it('freezes exact elapsed times without accepting fractional microseconds or reversed order', () => {
  expect(validFrozenCupTimes([60_001.020, 60_001.020, 60_001.470])).toBe(true)
  expect(validFrozenCupTimes([60_001.470, 60_001.020])).toBe(false)
  expect(validFrozenCupTimes([60_001.0201])).toBe(false)
  expect(validFrozenCupTimes([Number.POSITIVE_INFINITY])).toBe(false)
})
