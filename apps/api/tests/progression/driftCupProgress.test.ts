import { dailyDriftGoal } from '../../../../src/domain/progression/featuredQuests.js'
import { periodIds } from '../../../../src/domain/progression/quests.js'
import { expect, it } from 'vitest'
import { createProgress } from '../../src/progression/progress.js'
import { applyCupDriftProgress } from '../../src/progression/driftCupProgress.js'
import { awardSoloDrift } from '../../src/progression/driftMasteryAward.js'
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

const scored = { clean: false, skill: false }
const precise = { clean: true, skill: true }

it('records each car without paying per-car XP and rewards strict same-car improvement', () => {
  const player = createProgress('111', now)
  const first = awardSoloDrift(player, course, 'blue', 40, scored)
  expect(first.driverProgress).toMatchObject({ totalXp: 250,
    driftMastery: { [course]: { stars: 1, bestScore: 40, soloBests: { blue: 40 } } } })
  expect(awardSoloDrift(first, course, 'blue', 40, scored)).toBe(first)
  expect(awardSoloDrift(first, course, 'blue', 0, scored)).toBe(first)
  expect(awardSoloDrift(first, course, 'blue', 39, scored)).toBe(first)
  const improved = awardSoloDrift(first, course, 'blue', 41, scored)
  expect(improved.driverProgress).toMatchObject({ totalXp: 500,
    driftMastery: { [course]: { stars: 2, bestScore: 41, soloBests: { blue: 41 }, improved: true } } })
  expect(awardSoloDrift(improved, course, 'red', 1, scored).driverProgress).toMatchObject({ totalXp: 500,
    driftMastery: { [course]: { stars: 2, soloBests: { blue: 41, red: 1 }, improved: true } } })
})

it('combines Cup and Solo objectives without changing the Cup improvement reference', () => {
  const player = createProgress('111', now)
  const cup = applyCupDriftProgress(player, fact, now)
  const solo = awardSoloDrift(cup, course, 'blue', 20, scored)
  expect(solo.driverProgress).toMatchObject({ totalXp: 750,
    driftMastery: { [course]: { stars: 3, bestScore: 50, cupBestScore: 50, soloBests: { blue: 20 } } } })
  const soloFirst = awardSoloDrift(player, course, 'blue', 100, scored)
  const firstCup = applyCupDriftProgress(soloFirst, fact, now)
  expect(firstCup.driverProgress).toMatchObject({ driftMastery: { [course]: { bestScore: 100, cupBestScore: 50 } } })
  expect(firstCup.ledger.daily.counts.ghost).toBe(0)
  const betterCup = applyCupDriftProgress(solo, { ...fact, jobId: 'b'.repeat(64), score: 75 }, now)
  expect(betterCup.ledger.daily.counts.ghost).toBe(1)
  expect(betterCup.driverProgress).toMatchObject({ totalXp: 1000,
    driftMastery: { [course]: { stars: 4, bestScore: 75, cupBestScore: 75, soloBests: { blue: 20 } } } })
})

it('caps Solo Drift mastery at five stars and awards the full-mastery bonus once', () => {
  let player = createProgress('111', now)
  for (const car of ['blue', 'red', 'green', 'yellow'] as const) player = awardSoloDrift(player, course, car, 10, scored)
  expect(player.driverProgress?.totalXp).toBe(500)
  player = awardSoloDrift(player, course, 'blue', 8, precise)
  expect(player.driverProgress?.totalXp).toBe(1000)
  player = awardSoloDrift(player, course, 'blue', 11, scored)
  expect(player.driverProgress).toMatchObject({ totalXp: 1750,
    driftMastery: { [course]: { stars: 5, bestScore: 11, improved: true } } })
  const later = awardSoloDrift(player, course, 'red', 11, scored)
  expect(later.driverProgress?.driftMastery?.[course]?.soloBests?.red).toBe(11)
  expect(awardSoloDrift(later, course, 'red', 11, scored)).toBe(later)
  expect(later.driverProgress?.totalXp).toBe(1750)
})

it('fails closed on a new Solo course when bounded mastery storage is full', () => {
  const driftMastery = Object.fromEntries(Array.from({ length: 4096 }, (_, index) =>
    [`v3:${index.toString(16).padStart(16, '0')}`, { stars: 1, bestScore: 1 }]))
  const player = { ...createProgress('111', now), driverProgress: { ...emptyDriverProgress(), driftMastery } }
  expect(() => awardSoloDrift(player, course, 'blue', 10, scored)).toThrow('Drift mastery storage limit reached.')
})

it('pays only beyond an existing Cup rank even when a finish completes three objectives together', () => {
  const cup = applyCupDriftProgress(createProgress('111', now), fact, now)
  const shared = awardSoloDrift(cup, course, 'green', 120, precise)
  expect(shared.driverProgress).toMatchObject({ totalXp: 750, driftMastery: {
    [course]: { stars: 3, cupBestScore: 50, clean: true, skill: true, soloBests: { green: 120 } },
  } })
  const improved = awardSoloDrift(shared, course, 'green', 121, scored)
  expect(improved.driverProgress?.totalXp).toBe(1000)
  const full = applyCupDriftProgress(improved, { ...fact, score: 100, jobId: 'e'.repeat(64) }, now)
  expect(full.driverProgress?.totalXp).toBe(1750)
  let again = full
  for (const car of ['blue', 'red', 'yellow'] as const) again = awardSoloDrift(again, course, car, 1, scored)
  expect(again.driverProgress?.totalXp).toBe(1750)
})

it('credits each Cup chain once alongside existing quests, including delayed reconciliation and legacy jobs', () => {
  const original = applyCupDriftProgress(createProgress('111', now), fact, now)
  expect(original.ledger.weekly.featured).toBeUndefined()
  const evidence = { ...fact, score: 120, jobId: '2'.repeat(64), car: dailyDriftGoal(periodIds(now).daily).car,
    driftQuest: { clean: true, skill: true, hunterPoints: 3 } }
  const credited = applyCupDriftProgress(original, evidence, now)
  expect(credited.ledger.daily.featured?.drift).toBe(1)
  expect(credited.ledger.weekly.featured?.drift).toBe(3)
  expect(credited.ledger.daily.counts).toMatchObject({ finish: 2, win: 1, ghost: 1 })
  expect(applyCupDriftProgress(credited, evidence, now)).toEqual(credited)
  const later = applyCupDriftProgress(original, evidence, now + 86_400_000)
  expect(later.ledger.daily.featured).toBeUndefined()
  expect(later.ledger.weekly.featured?.drift).toBe(3)
  expect(() => applyCupDriftProgress(original, { ...evidence, driftQuest: { ...evidence.driftQuest, hunterPoints: 6 } }, now)).toThrow()
})
