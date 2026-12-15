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
  expect(driverReceipt(next, id)).toEqual({ raceId: id, xp: 865, newStars: 3, totalXp: 865 })
  expect(publicDriverProgress(next)).toEqual({ totalXp: 865, mastery: next.mastery, legacyReactionLevel: 0 })
  expect(() => finishDriverRace(next, id, finish, now + 26_000)).toThrow('No active XP race authorization.')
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
