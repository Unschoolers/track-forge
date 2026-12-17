import { projectOutfitHistory } from '../../src/progression/outfitHistory.js'
import { PODIUM_CUP_START, weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { expect, it } from 'vitest'
import { createProgress } from '../../src/progression/progress.js'
import { emptyDriverProgress, finishDriverRace, issueDriverRace, type DriverRaceSetup } from '../../src/progression/driverProgress.js'
import { progressionHistory } from '../../src/progression/progressionHistory.js'
import { grantWeeklyCupXp } from '../../src/cups/weeklyCupXp.js'
import { WEEKLY_CUP_XP_START } from '../../../../src/domain/progression/weeklyCupXp.js'
import { decodeProgressionHistory } from '../../../../src/domain/progression/progressionHistory.js'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'

it('projects exactly the committed Career receipt and final Cup total without changing XP', () => {
  const now = 100_000
  const setup: DriverRaceSetup = { course: 'v3:0123456789abcdef', masteryEligible: true, car: 'blue',
    difficulty: 'hard', mode: 'normal', personalGhost: false }
  const started = issueDriverRace(emptyDriverProgress(), setup, now)
  const raceId = requireFixture(started.active).id
  const finished = finishDriverRace(started, raceId,
    { elapsedMs: 20_000, competitiveWin: true, recoveryFree: true, ghostBeaten: false }, now + 25_000)
  const complete = grantWeeklyCupXp({ ...createProgress('player', now), driverProgress: finished }, WEEKLY_CUP_XP_START)
  const settled = grantWeeklyCupXp(complete, WEEKLY_CUP_XP_START, { rank: 4, entrants: 100 })
  const history = progressionHistory(settled)
  expect(history).toEqual({
    races: [{ raceId, xp: 865, newStars: 3, at: now + 25_000, car: 'blue', mode: 'normal' }],
    cups: [{ week: WEEKLY_CUP_XP_START, xp: 750, settled: true }],
  })
  expect(decodeProgressionHistory(history)).toEqual(history)
  expect(settled.driverProgress?.totalXp).toBe(1615)
  expect(progressionHistory(createProgress('other', now))).toEqual({ races: [], cups: [] })
})

it('preserves a legacy receipt without assigning a date or source', () => {
  const receipt = { raceId: '00000000-0000-0000-0000-000000000001', xp: 25, newStars: 0, totalXp: 25 }
  const current = { ...createProgress('legacy', 0), driverProgress: { ...emptyDriverProgress(), totalXp: 25, receipts: [receipt] } }
  expect(progressionHistory(current)).toEqual({ races: [{ raceId: receipt.raceId, xp: 25, newStars: 0 }], cups: [] })
  expect(progressionHistory(null)).toEqual({ races: [], cups: [] })
})

it('projects real legacy grant dates and seasonal source identities while rejecting other owners', () => {
  const week = PODIUM_CUP_START
  const entitlementId = `reward:cup:${week}`
  const grant = { id: `grant:${entitlementId}`, entitlementId, userId: 'player', kind: 'reward-grant' as const,
    outfitId: weeklyCup(week).reward, grantedAt: 500 }
  const player = { ...createProgress('player', 0), ownedOutfits: ['blue:seasonal-foo'],
    seasonalProgress: [{ id: 'winter-quest', fingerprint: 'test', count: 1, completed: true, rewardOutfitId: 'blue:seasonal-foo' }] }
  const metadata = projectOutfitHistory(player, [grant])
  expect(metadata).toEqual({ outfits: [{ outfitId: 'blue:seasonal-foo', eventId: 'winter-quest' }],
    legacyCupGrants: [{ week, outfitId: grant.outfitId, at: 500 }] })
  expect(decodeProgressionHistory(progressionHistory(player, metadata))).toEqual({ races: [], cups: [], ...metadata })
  expect(() => projectOutfitHistory(player, [{ ...grant, userId: 'other' }])).toThrow('Invalid legacy outfit history receipt.')
  expect(() => projectOutfitHistory(player, [grant, grant])).toThrow('Duplicate legacy outfit history receipt.')
})
