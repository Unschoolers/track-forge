import { expect, it } from 'vitest'
import { advanceDriftMastery, driftMasteryStars } from '@/domain/progression/driftMastery'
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
  expect(decodeDriverProgress({ ...old, driftMastery: { [course]: { stars: 6, bestScore: 800 } } })).toBeUndefined()
  expect(decodeDriverProgress({ ...old, driftMastery: { bad: { stars: 1, bestScore: 10 } } })).toBeUndefined()
})
