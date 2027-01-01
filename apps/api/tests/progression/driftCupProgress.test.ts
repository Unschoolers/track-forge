import { expect, it } from 'vitest'
import { createProgress } from '../../src/progression/progress.js'
import { applyCupDriftProgress } from '../../src/progression/driftCupProgress.js'
import { decodeDriverProgress } from '../../../../src/domain/progression/driverXp.js'
import { emptyDriverProgress, finishDriverRace, issueDriverRace, publicDriverProgress } from '../../src/progression/driverProgress.js'
import { mergeDriftCompletionRounds, validDriftCompletionRounds } from '../../src/cups/cupCompletionIntent.js'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'

const now = Date.UTC(2026, 11, 31, 12)
const course = 'v3:0123456789abcdef'
const fact = { jobId: 'a'.repeat(64), course, reference: 100, score: 50, occurredAt: now }

it('advances verified daily and weekly challenges, awarding new mastery XP only once', () => {
  const player = createProgress('111', now)
  const first = applyCupDriftProgress(player, fact, now)
  expect(first.driverProgress).toMatchObject({ totalXp: 750, mastery: {}, driftMastery: { [course]: { stars: 3, bestScore: 50 } } })
  expect(first.ledger.daily.counts).toMatchObject({ finish: 1, win: 0, ghost: 0 })
  expect(first.ledger.weekly.counts).toMatchObject({ finish: 1, win: 0, ghost: 0 })
  expect(applyCupDriftProgress(first, fact, now)).toBe(first)
  const higher = { ...fact, jobId: 'b'.repeat(64), score: 100 }
  const next = applyCupDriftProgress(first, higher, now)
  expect(next.driverProgress).toMatchObject({ totalXp: 1750, driftMastery: { [course]: { stars: 5, bestScore: 100 } } })
  expect(next.ledger.daily.counts).toMatchObject({ finish: 2, win: 1, ghost: 1 })
  expect(next.ledger.weekly.counts).toMatchObject({ finish: 2, win: 1, ghost: 1 })
  expect(next.ledger.inventory).toBe(player.ledger.inventory)
  expect(applyCupDriftProgress(next, higher, now)).toBe(next)
})

it('retains permanent mastery when verification arrives after UTC rollover without re-crediting quests', () => {
  const nextDay = now + 86_400_000
  const player = createProgress('111', nextDay)
  const next = applyCupDriftProgress(player, fact, nextDay)
  expect(next.driverProgress?.totalXp).toBe(750)
  expect(next.ledger.daily.counts.finish).toBe(0)
  expect(next.ledger.weekly.counts.finish).toBe(1)
  expect(applyCupDriftProgress(next, fact, nextDay)).toBe(next)
  const nextWeek = nextDay + 7 * 86_400_000
  const late = createProgress('111', nextWeek)
  expect(applyCupDriftProgress(late, fact, nextWeek).ledger).toBe(late.ledger)
  expect(() => applyCupDriftProgress(player, { ...fact, score: 0 }, nextDay)).toThrow()
  expect(() => applyCupDriftProgress(player, { ...fact, occurredAt: nextDay + 1 }, nextDay)).toThrow()
})

it('never discards Drift mastery when a pending Race authorization later finishes', () => {
  const started = issueDriverRace(emptyDriverProgress(), { course, masteryEligible: true, car: 'blue', difficulty: 'hard',
    mode: 'normal', personalGhost: false }, now)
  const current = applyCupDriftProgress({ ...createProgress('111', now), driverProgress: started }, fact, now)
  const driver = requireFixture(current.driverProgress)
  const ticket = requireFixture(driver.active)
  const finished = finishDriverRace(driver, ticket.id, { elapsedMs: 20_000, competitiveWin: true,
    recoveryFree: true, ghostBeaten: false }, now + 25_000)
  expect(finished.totalXp).toBe(1615)
  expect(finished.driftMastery).toEqual(driver.driftMastery)
  expect(decodeDriverProgress(publicDriverProgress(finished))).toEqual(publicDriverProgress(finished))
})

it('merges durable completed round facts without double-counting or accepting conflicting evidence', () => {
  const initial = requireFixture(mergeDriftCompletionRounds(undefined, [fact]))
  expect(validDriftCompletionRounds(initial)).toBe(true)
  expect(mergeDriftCompletionRounds(initial, [fact])).toBe(initial)
  expect(() => mergeDriftCompletionRounds(initial, [{ ...fact, score: 70 }])).toThrow('changed')
  expect(validDriftCompletionRounds([fact, fact])).toBe(false)
})
