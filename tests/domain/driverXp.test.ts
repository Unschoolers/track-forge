import { describe, expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/carId'
import { claimableDriverLevels, decodeDriverProgress, driverLevelRewardCans, isDriverXpCourseLengthEligible, driverLevel, driverRaceAward, emptyTrackMastery, masteryStars, type DriverRaceFacts } from '@/domain/progression/driverXp'

const finish: DriverRaceFacts = {
  car: 'blue', competitiveWin: false, hardDifficulty: false, recoveryFree: false, beatPersonalGhost: false,
}

describe('driver lifetime XP', () => {
  it('keeps each earned reward claimable until its own permanent receipt exists', () => {
    const progress = { totalXp: 3500, mastery: {}, claimedLevels: [2] }
    expect(claimableDriverLevels(progress)).toEqual([1, 3])
    expect(decodeDriverProgress(progress)).toEqual(progress)
    expect(decodeDriverProgress({ ...progress, claimedLevels: [4] })).toBeUndefined()
    expect(decodeDriverProgress({ ...progress, claimedLevels: [2, 2] })).toBeUndefined()
  })

  it('requires at least 3000 world units of compiled course length', () => {
    for (const length of [NaN, Infinity, -1, 900, 2999.99]) {
      expect(isDriverXpCourseLengthEligible(length)).toBe(false)
    }
    expect(isDriverXpCourseLengthEligible(3000)).toBe(true)
    expect(isDriverXpCourseLengthEligible(3540)).toBe(true)
  })

  it('awards five random cans per reached level, including multiple level-ups', () => {
    expect(driverLevelRewardCans(0, 0)).toBe(0)
    expect(driverLevelRewardCans(0, 1)).toBe(5)
    expect(driverLevelRewardCans(1, 2)).toBe(10)
    expect(driverLevelRewardCans(0, 3)).toBe(30)
    expect(driverLevelRewardCans(4, 5)).toBe(25)
    expect(() => driverLevelRewardCans(3, 2)).toThrow(RangeError)
  })

  it('doubles each incremental level cost with carryover', () => {
    expect(driverLevel(0)).toEqual({ level: 0, xp: 0, required: 500 })
    expect(driverLevel(499)).toEqual({ level: 0, xp: 499, required: 500 })
    expect(driverLevel(500)).toEqual({ level: 1, xp: 0, required: 1000 })
    expect(driverLevel(1499)).toEqual({ level: 1, xp: 999, required: 1000 })
    expect(driverLevel(1500)).toEqual({ level: 2, xp: 0, required: 2000 })
    expect(driverLevel(3750)).toEqual({ level: 3, xp: 250, required: 4000 })
    expect(driverLevel(511500)).toEqual({ level: 10, xp: 0, required: 512000 })
  })

  it('rejects invalid saved experience rather than silently resetting it', () => {
    for (const invalid of [-1, 1.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => driverLevel(invalid)).toThrow(RangeError)
    }
  })

  it('rewards a finish and does not treat a Hard loss as a win', () => {
    expect(driverRaceAward(emptyTrackMastery(), finish).xp).toBe(25)
    expect(driverRaceAward(emptyTrackMastery(), { ...finish, hardDifficulty: true }).xp).toBe(25)
  })

  it('grants new mastery stars once but continues rewarding legitimate races', () => {
    const race = { ...finish, competitiveWin: true, hardDifficulty: true, recoveryFree: true }
    const first = driverRaceAward(emptyTrackMastery(), race)
    expect(first.newStars).toBe(3)
    expect(first.xp).toBe(865)
    const repeat = driverRaceAward(first.mastery, race)
    expect(repeat.newStars).toBe(0)
    expect(repeat.xp).toBe(115)
  })

  it('requires wins with each distinct car and grants the full mastery bonus only once', () => {
    let mastery = driverRaceAward(emptyTrackMastery(), { ...finish, competitiveWin: true, hardDifficulty: true, recoveryFree: true }).mastery
    const ghost = driverRaceAward(mastery, { ...finish, beatPersonalGhost: true })
    expect(ghost.xp).toBe(310)
    mastery = ghost.mastery
    for (const car of CAR_IDS.filter(car => car !== 'yellow')) {
      mastery = driverRaceAward(mastery, { ...finish, car, competitiveWin: true }).mastery
    }
    expect(masteryStars(mastery)).toBe(4)
    const last = driverRaceAward(mastery, { ...finish, car: 'yellow', competitiveWin: true })
    expect(last.newStars).toBe(1)
    expect(last.xp).toBe(800)
    expect(masteryStars(last.mastery)).toBe(5)
    expect(driverRaceAward(last.mastery, { ...finish, car: 'yellow', competitiveWin: true }).xp).toBe(50)
  })
})
