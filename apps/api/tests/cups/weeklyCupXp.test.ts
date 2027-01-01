import { SEASON_CHAMPIONSHIP } from '../../../../src/domain/progression/winterEdition.js'
import { expect, it } from 'vitest'
import { advanceForgePass, createProgress } from '../../src/progression/progress.js'
import { emptyDriverProgress } from '../../src/progression/driverProgress.js'
import { grantWeeklyCupRewards, grantWeeklyCupXp, validWeeklyCupXpReceipts } from '../../src/cups/weeklyCupXp.js'
import { WEEKLY_CUP_XP_START, weeklyCupXpTotal } from '../../../../src/domain/progression/weeklyCupXp.js'

import { FORGE_PASS, forgeLevel } from '../../../../src/domain/progression/forgePass.js'
import { periodIds } from '../../../../src/domain/progression/quests.js'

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

it('recovers separate Cup credits using acceptance time even when the player ledger is past the season cutoff', () => {
  const { startsAt, endsAt } = FORGE_PASS
  const [earlierCup, , , lastCup] = SEASON_CHAMPIONSHIP.weeks
  const afterSeason = createProgress('racer', endsAt)
  const earlier = grantWeeklyCupRewards(afterSeason, earlierCup, startsAt)
  const placement = { rank: 1, entrants: 100 }
  const settled = grantWeeklyCupRewards(earlier, lastCup, undefined, placement)
  expect(settled.forgePass?.cups).toEqual([earlierCup])

  const recovered = grantWeeklyCupRewards(settled, lastCup, endsAt - 1, placement)
  expect(recovered.forgePass?.cups).toEqual([earlierCup, lastCup])
  expect(recovered.driverProgress?.totalXp).toBe(settled.driverProgress?.totalXp)
  expect(grantWeeklyCupRewards(recovered, lastCup, endsAt - 1, placement)).toBe(recovered)

  const lateCup = lastCup + 7
  const late = grantWeeklyCupRewards(recovered, lateCup, endsAt)
  expect(late.weeklyCupXp?.[String(lateCup)]).toEqual({ xp: 250, settled: false })
  expect(late.forgePass).toBe(recovered.forgePass)
})

it.each(['daily', 'cup'] as const)('awards level 20 only when the second credit arrives, with %s first', first => {
  const { startsAt, endsAt } = FORGE_PASS
  const acceptedAt = endsAt - 1
  const [earlierCup, , , lastCup] = SEASON_CHAMPIONSHIP.weeks
  const firstDay = periodIds(startsAt).daily
  const days = Array.from({ length: FORGE_PASS.levels - 3 }, (_, offset) => firstDay + offset)
  const spins = [{ seasonId: FORGE_PASS.id, day: 1, lane: 'founder', color: 'gold' }] as const
  const player = createProgress('racer', acceptedAt)
  const daily = { ...player.ledger.daily, counts: { ...player.ledger.daily.counts, finish: 3, win: 1, ghost: 1, multiplayer: 1 } }
  const ready = { ...player, ledger: { ...player.ledger, daily }, forgePass: { seasonId: FORGE_PASS.id, days, spins } }
  const starting = grantWeeklyCupRewards(ready, earlierCup, startsAt)
  const applyDaily = (progress: typeof starting) => advanceForgePass(progress, acceptedAt)
  const applyCup = (progress: typeof starting) => grantWeeklyCupRewards(progress, lastCup, acceptedAt)
  const nearCap = first === 'daily' ? applyDaily(starting) : applyCup(starting)
  expect(forgeLevel(nearCap.forgePass)).toBe(19)
  expect(nearCap.sleighSkin).toBeUndefined()

  const complete = first === 'daily' ? applyCup(nearCap) : applyDaily(nearCap)
  expect(forgeLevel(complete.forgePass)).toBe(FORGE_PASS.levels)
  expect(complete.sleighSkin).toBe('owned')
  expect(complete.forgePass).toEqual({ seasonId: FORGE_PASS.id, days: [...days, daily.id], cups: [earlierCup, lastCup], spins })
  expect(applyDaily(applyCup(complete))).toBe(complete)
  const extraCup = grantWeeklyCupRewards(complete, earlierCup + 7, acceptedAt)
  expect(extraCup.forgePass).toBe(complete.forgePass)
  expect(extraCup.sleighSkin).toBe('owned')
})
