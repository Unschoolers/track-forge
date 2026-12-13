import { describe, expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/carId'
import { claimableDriverLevels, decodeDriverProgress, driverLevelCost, driverLevelThreshold, driverLevelRewardCans, isDriverXpCourseLengthEligible, driverLevel, driverRaceAward, emptyTrackMastery, masteryStars, type DriverRaceFacts } from '@/domain/progression/driverXp'

const finish: DriverRaceFacts = {
  car: 'blue', competitiveWin: false, hardDifficulty: false, recoveryFree: false, beatPersonalGhost: false,
}

describe('driver lifetime XP', () => {
  it('keeps each earned reward claimable until its own permanent receipt exists', () => {
    const progress = { totalXp: 7000, mastery: {}, claimedLevels: [2], legacyReactionLevel: 0 }
    expect(claimableDriverLevels(progress)).toEqual([1, 3, 4, 5])
    expect(decodeDriverProgress(progress)).toEqual(progress)
    expect(decodeDriverProgress({ ...progress, claimedLevels: [6] })).toBeUndefined()
    expect(decodeDriverProgress({ ...progress, claimedLevels: [2, 2] })).toBeUndefined()
  })

  it('requires at least 3000 world units of compiled course length', () => {
    for (const length of [NaN, Infinity, -1, 900, 2999.99]) {
      expect(isDriverXpCourseLengthEligible(length)).toBe(false)
    }
    expect(isDriverXpCourseLengthEligible(3000)).toBe(true)
    expect(isDriverXpCourseLengthEligible(3540)).toBe(true)
  })

  it('caps random cans per reached level, including multiple level-ups', () => {
    expect(driverLevelRewardCans(0, 0)).toBe(0)
    expect(driverLevelRewardCans(0, 1)).toBe(5)
    expect(driverLevelRewardCans(1, 2)).toBe(10)
    expect(driverLevelRewardCans(0, 3)).toBe(30)
    expect(driverLevelRewardCans(4, 5)).toBe(25)
    expect(driverLevelRewardCans(5, 6)).toBe(25)
    expect(driverLevelRewardCans(5, 6, 1)).toBe(30)
    expect(driverLevelRewardCans(0, 50)).toBe(1200)
    expect(() => driverLevelRewardCans(3, 2)).toThrow(RangeError)
  })

  it('increases every level by 100 XP without a cap and preserves lifetime XP', () => {
    expect(driverLevel(0)).toEqual({ level: 0, xp: 0, required: 1000 })
    expect(driverLevel(999)).toEqual({ level: 0, xp: 999, required: 1000 })
    expect(driverLevel(1000)).toEqual({ level: 1, xp: 0, required: 1100 })
    expect(driverLevel(2099)).toEqual({ level: 1, xp: 1099, required: 1100 })
    expect(driverLevel(2100)).toEqual({ level: 2, xp: 0, required: 1200 })
    expect(driverLevel(8020)).toEqual({ level: 6, xp: 520, required: 1600 })
    expect(Array.from({ length: 50 }, (_, i) => driverLevelCost(i + 1))).toEqual(Array.from({ length: 50 }, (_, i) => 1000 + i * 100))
    expect([5,10,15,20,25,30,35,40,45,50].map(driverLevelThreshold)).toEqual([6000,14500,25500,39000,55000,73500,94500,118000,144000,172500])
    expect(driverLevel(172499).level).toBe(49)
    expect(driverLevel(Number.MAX_SAFE_INTEGER)).toEqual({ level: 50, xp: 5900, required: 5900 })
  })

  it('accepts legacy claims above the recalculated level but never offers them again', () => {
    const progress = { totalXp: 8020, mastery: {}, claimedLevels: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }
    expect(decodeDriverProgress(progress)).toEqual(progress)
    expect(decodeDriverProgress({ ...progress, legacyReactionLevel: 10 })).toEqual({ ...progress, legacyReactionLevel: 10 })
    expect(decodeDriverProgress({ ...progress, legacyReactionLevel: 11 })).toBeUndefined()
    expect(decodeDriverProgress({ ...progress, legacyReactionLevel: 0 })).toBeUndefined()
    expect(decodeDriverProgress({ ...progress, claimedLevels: [51] })).toBeUndefined()
    expect(claimableDriverLevels(progress)).toEqual([])
    expect(claimableDriverLevels({ ...progress, totalXp: 14500 })).toEqual([])
    expect(claimableDriverLevels({ ...progress, totalXp: 16500 })).toEqual([11])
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
