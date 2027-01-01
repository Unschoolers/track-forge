import { expect, it } from 'vitest'
import { advanceDriftMastery, advanceSoloDriftMastery, cupDriftBestScore, driftMasteryStars, soloDriftStars } from '@/domain/progression/driftMastery'
import { decodeDriverProgress } from '@/domain/progression/driverXp'
import { sprint, circuit } from '@/domain/race/driftLayouts'
import { courseIdentity } from '@/domain/track/courseIdentity'
import { driftMasteryCourse } from '@/domain/track/driftMasteryCourse'
import { trackFromDriftLayout } from '@/domain/track/driftTrack'

it('uses positive scoring finishes and four calibrated bands without lowering earned stars', () => {
  expect(advanceDriftMastery(undefined, 0, 100)).toBeUndefined()
  expect(driftMasteryStars()).toBe(0)
  for (const [score, stars] of [[1, 1], [25, 2], [50, 3], [75, 4], [100, 5], [200, 5]] as const) {
    expect(advanceDriftMastery(undefined, score, 100)).toEqual({ stars, bestScore: score })
  }
  const previous = { stars: 5, bestScore: 100 }
  expect(advanceDriftMastery(previous, 80, 100)).toBe(previous)
  expect(advanceDriftMastery(previous, 150, 200)).toEqual({ stars: 5, bestScore: 150 })
  expect(() => advanceDriftMastery(undefined, 100, 0)).toThrow()
})

it('derives identity from the same flat Drift course for editor and server layouts', () => {
  for (const layout of [sprint, circuit]) {
    const course = driftMasteryCourse(layout)
    expect(course).toBe(courseIdentity(trackFromDriftLayout(layout, 'Original')))
    expect(driftMasteryCourse({ ...layout, seconds: layout.seconds + 1 })).not.toBe(course)
    expect(driftMasteryCourse({ ...layout, points: layout.points.map(point => ({ ...point, tension: 0.1 })) })).toBe(course)
  }
})

it('preserves old snapshots and validates optional Drift mastery independently of Race', () => {
  const old = { totalXp: 1000, mastery: {}, claimedLevels: [1] }
  expect(decodeDriverProgress(old)).toEqual(old)
  const course = driftMasteryCourse(sprint)
  const newer = { ...old, driftMastery: { [course]: { stars: 4, bestScore: 800 } } }
  expect(decodeDriverProgress(newer)).toEqual(newer)
  expect(decodeDriverProgress({ ...old, driftMastery: { [course]: {
    stars: 1, bestScore: 20, soloBests: { blue: 20 },
  } } })).toMatchObject({ driftMastery: { [course]: { bestScore: 20, soloBests: { blue: 20 } } } })
  expect(decodeDriverProgress({ ...old, driftMastery: { [course]: {
    stars: 2, bestScore: 25, cupBestScore: 20, soloBests: { blue: 25 }, improved: true,
  } } })).toMatchObject({ driftMastery: { [course]: { cupBestScore: 20, bestScore: 25 } } })
  expect(decodeDriverProgress({ ...old, driftMastery: { [course]: { stars: 1, bestScore: 0, soloBests: { blue: 20 } } } })).toBeUndefined()
  expect(decodeDriverProgress({ ...old, driftMastery: { [course]: { stars: 6, bestScore: 800 } } })).toBeUndefined()
  expect(decodeDriverProgress({ ...old, driftMastery: { bad: { stars: 1, bestScore: 10 } } })).toBeUndefined()
})

const scored = { clean: false, skill: false }
const precise = { clean: true, skill: true }

it('counts four distinct cars as one objective and only a strict same-car improvement as another', () => {
  const first = advanceSoloDriftMastery(undefined, 'blue', 100, scored)
  expect(first).toEqual({ stars: 1, bestScore: 100, soloBests: { blue: 100 } })
  expect(soloDriftStars(first)).toBe(1)
  expect(advanceSoloDriftMastery(first, 'blue', 100, scored)).toBe(first)
  expect(advanceSoloDriftMastery(first, 'blue', 99, scored)).toBe(first)
  const improved = advanceSoloDriftMastery(first, 'blue', 101, scored)
  expect(improved).toMatchObject({ stars: 2, bestScore: 101, soloBests: { blue: 101 }, improved: true })
  const secondCar = advanceSoloDriftMastery(improved, 'red', 1, scored)
  expect(secondCar).toMatchObject({ stars: 2, bestScore: 101, soloBests: { blue: 101, red: 1 }, improved: true })
  expect(advanceSoloDriftMastery(secondCar, 'green', 0, scored)).toBe(secondCar)
  expect(() => advanceSoloDriftMastery(secondCar, 'green', -1, scored)).toThrow()
})

it('keeps Cup and Solo bests independent while shared stars never fall', () => {
  const cup = advanceDriftMastery(undefined, 50, 100)
  const mixed = advanceSoloDriftMastery(cup, 'blue', 20, scored)
  expect(mixed).toMatchObject({ stars: 3, bestScore: 50, cupBestScore: 50, soloBests: { blue: 20 } })
  expect(cupDriftBestScore(mixed)).toBe(50)
  const betterCup = advanceDriftMastery(mixed, 75, 100)
  expect(betterCup).toMatchObject({ stars: 4, bestScore: 75, cupBestScore: 75, soloBests: { blue: 20 } })

  const soloFirst = advanceSoloDriftMastery(undefined, 'blue', 200, scored)
  const laterCup = advanceDriftMastery(soloFirst, 50, 100)
  expect(laterCup).toMatchObject({ stars: 3, bestScore: 200, cupBestScore: 50, soloBests: { blue: 200 } })
  expect(cupDriftBestScore(laterCup)).toBe(50)
  expect(advanceDriftMastery(laterCup, 25, 100)).toBe(laterCup)
})

it('keeps the verified PB while unlocking missed objectives on a lower scoring run', () => {
  const high = advanceSoloDriftMastery(undefined, 'green', 2950, scored)
  const tidy = advanceSoloDriftMastery(high, 'green', 1800, precise)
  expect(tidy).toEqual({ stars: 3, bestScore: 2950, soloBests: { green: 2950 }, clean: true, skill: true })
  expect(advanceSoloDriftMastery(tidy, 'green', 1800, precise)).toBe(tidy)
  const better = advanceSoloDriftMastery(tidy, 'green', 2951, scored)
  expect(better).toMatchObject({ stars: 4, improved: true, clean: true, skill: true })
  const course = driftMasteryCourse(sprint)
  const snapshot = { totalXp: 1000, mastery: {}, driftMastery: { [course]: better } }
  expect(decodeDriverProgress(snapshot)).toEqual(snapshot)
  for (const patch of [{ skill: 1 }, { clean: 'yes' }, { stars: 3 }, { soloBests: undefined }]) {
    expect(decodeDriverProgress({ ...snapshot, driftMastery: { [course]: { ...better, ...patch } } })).toBeUndefined()
  }
})

it('retains previously paid car stars without awarding unproven clean or combo objectives', () => {
  const legacy = { stars: 4, bestScore: 50, soloBests: { blue: 50, red: 10, yellow: 5, green: 25 } }
  const previous = { totalXp: 1000, mastery: {}, driftMastery: { [driftMasteryCourse(sprint)]: legacy } }
  expect(decodeDriverProgress(previous)).toEqual(previous)
  expect(soloDriftStars(legacy)).toBe(2)
  expect(advanceSoloDriftMastery(legacy, 'blue', 40, precise)).toMatchObject({ stars: 4, clean: true, skill: true })
  expect(advanceSoloDriftMastery(undefined, 'blue', 0, precise)).toBeUndefined()
})
