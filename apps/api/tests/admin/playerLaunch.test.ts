import { expect, it } from 'vitest'
import { emptyRaceMilestones, markRaceMilestone, playerLaunch, readRaceMilestones } from '../../src/admin/playerLaunch.js'

const day = 86_400_000
const now = 1_800_000_000_000
const empty = emptyRaceMilestones()

it.each([
  [-1, empty], [0, { ...empty, firstDay: true }], [day - 1, { ...empty, firstDay: true }],
  [day, { ...empty, nextDay: true }], [2 * day - 1, { ...empty, nextDay: true }],
  [2 * day, empty], [7 * day - 1, empty], [7 * day, { ...empty, daySeven: true }],
  [8 * day - 1, { ...empty, daySeven: true }], [8 * day, empty],
])('marks only the matching elapsed window at %i', (elapsed, expected) => {
  expect(markRaceMilestone(empty, now, now + elapsed)).toEqual(expected)
})

it('keeps previous flags and rejects malformed tracking as unknown', () => {
  expect(markRaceMilestone({ ...empty, firstDay: true }, now, now + day)).toEqual({
    firstDay: true, nextDay: true, daySeven: false,
  })
  expect(readRaceMilestones({ firstDay: true })).toBeUndefined()
  expect(readRaceMilestones(null)).toBeUndefined()
  expect(readRaceMilestones({ ...empty, nextDay: 'true' })).toBeUndefined()
})

it('counts only fully observed windows in both numerator and denominator', () => {
  const yes = { firstDay: true, nextDay: true, daySeven: true }
  const players = [
    { firstSyncedAt: now - day + 1, raceMilestones: yes },
    { firstSyncedAt: now - day, raceMilestones: yes },
    { firstSyncedAt: now - 2 * day, raceMilestones: { ...yes, nextDay: false } },
    { firstSyncedAt: now - 8 * day + 1, raceMilestones: yes },
    { firstSyncedAt: now - 8 * day, raceMilestones: { ...yes, daySeven: false } },
    { firstSyncedAt: now - 30 * day, raceMilestones: yes },
    { firstSyncedAt: now - 30 * day - 1, raceMilestones: yes },
    { firstSyncedAt: now + 1, raceMilestones: yes },
    { firstSyncedAt: now - 9 * day },
    { raceMilestones: yes },
  ]
  expect(playerLaunch(players, now)).toEqual({
    firstDay: { value: 5, total: 5 }, nextDay: { value: 3, total: 4 }, daySeven: { value: 1, total: 2 },
  })
  expect(playerLaunch([], now)).toEqual({
    firstDay: { value: 0, total: 0 }, nextDay: { value: 0, total: 0 }, daySeven: { value: 0, total: 0 },
  })
})
