import { expect, it } from 'vitest'
import { createProgress } from '../../src/progression/progress.js'
import { emptyDriverProgress } from '../../src/progression/driverProgress.js'
import { grantWeeklyCupXp, validWeeklyCupXpReceipts } from '../../src/cups/weeklyCupXp.js'
import { WEEKLY_CUP_XP_START, weeklyCupXpTotal } from '../../../../src/domain/progression/weeklyCupXp.js'

const week = WEEKLY_CUP_XP_START
const player = () => createProgress('racer', Date.UTC(2026, 11, 14))

it.each([[1, 100, 1000], [3, 100, 1000], [4, 100, 750], [5, 100, 750],
  [6, 100, 500], [25, 100, 500], [26, 100, 250], [4, 4, 250]])('uses the existing placement boundary for rank %i of %i', (rank, entrants, xp) => {
  expect(weeklyCupXpTotal(rank, entrants)).toBe(xp)
})

it('awards completion once, tops up once and preserves prior XP', () => {
  const initial = { ...player(), driverProgress: { ...emptyDriverProgress(), totalXp: 900 } }
  const finished = grantWeeklyCupXp(initial, week)
  expect(finished.driverProgress?.totalXp).toBe(1150)
  expect(grantWeeklyCupXp(finished, week)).toBe(finished)
  const settled = grantWeeklyCupXp(finished, week, { rank: 4, entrants: 100 })
  expect(settled.driverProgress?.totalXp).toBe(1650)
  expect(grantWeeklyCupXp(settled, week, { rank: 1, entrants: 100 })).toBe(settled)
  expect(grantWeeklyCupXp(settled, week)).toBe(settled)
  expect(grantWeeklyCupXp(settled, week + 7).driverProgress?.totalXp).toBe(1900)
  expect(validWeeklyCupXpReceipts(settled.weeklyCupXp)).toBe(true)
})

it('recovers a missing completion at settlement without backfilling older Cups', () => {
  const initial = player()
  expect(grantWeeklyCupXp(initial, week - 7, { rank: 1, entrants: 10 })).toBe(initial)
  const settled = grantWeeklyCupXp(initial, week, { rank: 1, entrants: 10 })
  expect(settled.driverProgress?.totalXp).toBe(1000)
  expect(grantWeeklyCupXp(settled, week)).toBe(settled)
})

it('marks Common as settled even with no remaining bonus and rejects malformed receipts', () => {
  const complete = grantWeeklyCupXp(player(), week)
  const settled = grantWeeklyCupXp(complete, week, { rank: 26, entrants: 100 })
  expect(settled.driverProgress?.totalXp).toBe(250)
  expect(settled.weeklyCupXp?.[String(week)]).toEqual({ xp: 250, settled: true })
  expect(grantWeeklyCupXp(settled, week, { rank: 1, entrants: 100 })).toBe(settled)
  expect(validWeeklyCupXpReceipts({ [week]: { xp: 1000, settled: false } })).toBe(false)
  expect(validWeeklyCupXpReceipts({ [week - 7]: { xp: 250, settled: true } })).toBe(false)
})

it('preserves legacy reactions before increasing Career XP', () => {
  const current = { ...player(), driverProgress: { totalXp: 8020, mastery: {}, receipts: [] } }
  const next = grantWeeklyCupXp(current, week)
  expect(next.driverProgress).toMatchObject({ totalXp: 8270, legacyReactionLevel: 10 })
})
