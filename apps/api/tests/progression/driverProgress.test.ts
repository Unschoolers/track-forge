import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { expect, it } from 'vitest'
import { DRIVER_SESSION_MS, driverReceipt, emptyDriverProgress, finishDriverRace, issueDriverRace, preserveLegacyReactions, publicDriverProgress, type DriverRaceSetup } from '../../src/progression/driverProgress.js'

const setup: DriverRaceSetup = { course: 'v3:0123456789abcdef', masteryEligible: true, car: 'blue',
  difficulty: 'hard', mode: 'normal', personalGhost: false }
const finish = { elapsedMs: 20_000, competitiveWin: true, recoveryFree: true, ghostBeaten: false }
const now = 100_000

it('consumes the online authorization together with the award and exposes only public progress', () => {
  const started = issueDriverRace(emptyDriverProgress(), setup, now)
  const id = started.active?.id ?? ''
  const next = finishDriverRace(started, id, finish, now + 25_000)
  expect(next.totalXp).toBe(865)
  expect(next.active).toBeUndefined()
  expect(driverReceipt(next, id)).toMatchObject({ raceId: id, xp: 865, newStars: 3, totalXp: 865,
    details: { at: now + 25_000, course: setup.course, car: 'blue', mode: 'normal', ghostMastery: 'not-ghost-race' },
    breakdown: { finish: 25, win: 25, hardWin: 50, cleanFinish: 15, beatPersonalGhost: 0, masteryStars: 750, fullMastery: 0, hourlyWithheld: 0 } })
  expect(publicDriverProgress(next)).toEqual({ totalXp: 865, mastery: next.mastery, legacyReactionLevel: 0 })
  expect(finishDriverRace(next, id, finish, now + 26_000)).toBe(next)
  expect(() => finishDriverRace(next, id, { ...finish, recoveryFree: false }, now + 26_000))
    .toThrow('XP race finish facts changed.')
})

it('reconciles only matching retained facts without consuming a later authorization', () => {
  const first = issueDriverRace(emptyDriverProgress(), setup, now)
  const id = requireFixture(first.active).id
  const settled = finishDriverRace(first, id, finish, now + 25_000)
  const later = issueDriverRace(settled, setup, now + 30_000)
  expect(finishDriverRace(later, id, finish, now + DRIVER_SESSION_MS)).toBe(later)
  for (const changed of [
    { ...finish, elapsedMs: 20_001 }, { ...finish, playerTime: 19 },
    { ...finish, competitiveWin: false }, { ...finish, recoveryFree: false },
    { ...finish, ghostBeaten: true },
  ]) {
    expect(() => finishDriverRace(later, id, changed, now + 31_000)).toThrow('XP race finish facts changed.')
  }
  const legacy = { ...later, receipts: [{ raceId: id, xp: 865, newStars: 3, totalXp: 865 }] }
  expect(() => finishDriverRace(legacy, id, finish, now + 31_000)).toThrow('XP race finish facts changed.')
})

it('does not grant offline, expired, superseded or implausibly fast submissions', () => {
  expect(() => finishDriverRace(emptyDriverProgress(), 'unknown', finish, now)).toThrow()
  const started = issueDriverRace(emptyDriverProgress(), setup, now)
  const id = started.active?.id ?? ''
  expect(() => finishDriverRace(started, id, finish, now + DRIVER_SESSION_MS)).toThrow('expired')
  expect(() => finishDriverRace(started, id, finish, now + 1)).toThrow('Invalid race duration.')
  expect(() => finishDriverRace(started, id, { ...finish, elapsedMs: 9999 }, now + 25_000)).toThrow('Invalid race duration.')
  const restarted = issueDriverRace(started, setup, now + 500)
  expect(() => finishDriverRace(restarted, id, finish, now + 25_000)).toThrow()
  expect(driverReceipt(restarted, id)).toBeUndefined()
})

it.each([
  [20_000, 30 * 60_000],
  [6_000_000, 8 * 60 * 60_000],
])('issues the bounded race window for a minimum duration of %i ms', (minimumElapsedMs, lifetimeMs) => {
  const started = issueDriverRace(emptyDriverProgress(), { ...setup, minimumElapsedMs }, now)
  const ticket = requireFixture(started.active)
  expect(ticket.expiresAt).toBe(now + lifetimeMs)
  expect(() => finishDriverRace(started, ticket.id, { ...finish, elapsedMs: minimumElapsedMs }, ticket.expiresAt))
    .toThrow('XP race authorization expired.')
})

it('prevents ghost races from claiming competitive wins and other ghosts from claiming personal bests', () => {
  const started = issueDriverRace(emptyDriverProgress(), { ...setup, mode: 'ghost' }, now)
  const id = started.active?.id ?? ''
  expect(() => finishDriverRace(started, id, finish, now + 25_000)).toThrow('Invalid competitive win.')
  expect(() => finishDriverRace(started, id, { ...finish, competitiveWin: false, ghostBeaten: true }, now + 25_000)).toThrow('Invalid personal ghost result.')
})

it('rejects ineligible courses before authorizing any XP', () => {
  expect(() => issueDriverRace(emptyDriverProgress(), { ...setup, masteryEligible: false }, now)).toThrow('Course is not eligible')
})

it('limits repeatable XP across a rolling hour without reducing mastery bonuses', () => {
  let progress = emptyDriverProgress()
  for (let index = 0; index < 20; index++) {
    const start = now + index * 30_000
    const issued = issueDriverRace(progress, setup, start)
    progress = finishDriverRace(issued, requireFixture(issued.active).id, finish, start + 25_000)
  }
  expect(progress.totalXp).toBe(2750)
  const start = now + 3600_000 + 30_000
  const issued = issueDriverRace(progress, setup, start)
  expect(finishDriverRace(issued, requireFixture(issued.active).id, finish, start + 25_000).totalXp).toBe(2865)
})

it('freezes the legacy reaction level before new XP is awarded, including an existing active race', () => {
  const legacy = { totalXp: 8020, mastery: {}, receipts: [], claimedLevels: [10] }
  expect(publicDriverProgress(legacy)).toEqual({ totalXp: 8020, mastery: {}, claimedLevels: [10], legacyReactionLevel: 10 })
  const started = issueDriverRace(legacy, setup, now)
  const active = requireFixture(started.active)
  const finished = finishDriverRace({ ...legacy, active }, active.id, finish, now + 25000)
  expect(finished).toMatchObject({ totalXp: 8885, claimedLevels: [10], legacyReactionLevel: 10 })
  expect(preserveLegacyReactions({ ...finished, totalXp: 20000 }).legacyReactionLevel).toBe(10)
  const fresh = issueDriverRace(emptyDriverProgress(), setup, now)
  expect(finishDriverRace(fresh, requireFixture(fresh.active).id, finish, now + 25000).legacyReactionLevel).toBe(0)
})

it('explains a fifth star from a personal ghost without changing the reward policy', () => {
  const before = { ...emptyDriverProgress(), mastery: { [setup.course]: {
    winningCars: ['blue', 'red', 'green', 'yellow'] as const, hardWin: true, cleanFinish: true, beatPersonalGhost: false,
  } } }
  const started = issueDriverRace(before, { ...setup, car: 'red', mode: 'ghost', personalGhost: true,
    ghostOrigin: 'personal', ghostTime: 21 }, now)
  const id = requireFixture(started.active).id
  const next = finishDriverRace(started, id, { ...finish, competitiveWin: false, ghostBeaten: true, playerTime: 20 }, now + 25_000)
  expect(driverReceipt(next, id)).toMatchObject({ xp: 825, newStars: 1,
    details: { car: 'red', ghostOrigin: 'personal', playerTime: 20, ghostTime: 21, ghostMastery: 'awarded',
      masteryBefore: { ghost: false }, masteryAfter: { ghost: true } },
    breakdown: { finish: 25, cleanFinish: 15, beatPersonalGhost: 35, masteryStars: 250, fullMastery: 500, hourlyWithheld: 0 } })
})

it('awards the last star when a creator victory also beats the pre-race personal best', () => {
  const before = { ...emptyDriverProgress(), mastery: { [setup.course]: {
    winningCars: ['blue', 'red', 'green', 'yellow'] as const, hardWin: true, cleanFinish: true, beatPersonalGhost: false,
  } } }
  const started = issueDriverRace(before, { ...setup, car: 'red', mode: 'ghost',
    ghostOrigin: 'creator', ghostTime: 22, personalGhostTime: 21 }, now)
  const id = requireFixture(started.active).id
  const next = finishDriverRace(started, id, { ...finish, competitiveWin: false, ghostBeaten: true, playerTime: 20 }, now + 25_000)
  expect(driverReceipt(next, id)).toMatchObject({ xp: 825, newStars: 1,
    details: { ghostOrigin: 'creator', personalGhost: false, ghostTime: 22, personalGhostTime: 21, ghostMastery: 'awarded' } })
})

it.each([
  { ghostOrigin: 'creator', ghostTime: 21 },
  { ghostOrigin: 'creator', ghostTime: 20.0001, personalGhostTime: 21 },
  { ghostOrigin: 'creator', ghostTime: 21, personalGhostTime: 20.0001 },
  { ghostOrigin: 'friend', ghostTime: 21, personalGhostTime: 22 },
  { ghostOrigin: 'weekly', ghostTime: 21, personalGhostTime: 22 },
] as const)('rejects unsupported personal victories against external ghosts %j', evidence => {
  const started = issueDriverRace(emptyDriverProgress(), { ...setup, mode: 'ghost', ...evidence }, now)
  const id = requireFixture(started.active).id
  const attempt = { ...finish, competitiveWin: false, playerTime: 20 }
  expect(() => finishDriverRace(started, id, { ...attempt, ghostBeaten: true }, now + 25_000)).toThrow('Invalid personal ghost result.')
  expect(finishDriverRace(started, id, attempt, now + 25_000).receipts[0]?.breakdown?.beatPersonalGhost).toBe(0)
})
