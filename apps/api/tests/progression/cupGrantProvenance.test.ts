import { expect, it } from 'vitest'
import { SEASON_CHAMPIONSHIP } from '../../../../src/domain/progression/winterEdition.js'
import { awardOutfit, type RacerCardAward } from '../../../../src/domain/progression/racerCards.js'
import { MONSTER_TRUCK_SKIN_ID } from '../../../../src/domain/progression/vehicleSkinId.js'
import { WEEKLY_CUP_XP_START } from '../../../../src/domain/progression/weeklyCupXp.js'
import { weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { grantWeeklyCupXp } from '../../src/cups/weeklyCupXp.js'
import { cupRewardGrants } from '../../src/progression/cupGrantProvenance.js'
import { createProgress, grantRacerCard, grantVehicleSkin } from '../../src/progression/progress.js'

const at = Date.UTC(2026, 11, 28)
const player = () => createProgress('racer', at)
const award = (week: number): RacerCardAward => ({
  week, car: weeklyCup(week).car, rank: 1, entrants: 100, revealed: false,
})

it('records the committed card and associated avatar identity with an explicit skin, once', () => {
  const week = SEASON_CHAMPIONSHIP.weeks[0]
  const initial = grantVehicleSkin(player(), MONSTER_TRUCK_SKIN_ID)
  const card = award(week)
  const committed = grantRacerCard(initial, card)
  const grants = cupRewardGrants(initial, committed, at, MONSTER_TRUCK_SKIN_ID)
  expect(grants).toHaveLength(1)
  expect(grants[0]).toMatchObject({
    userId: 'racer', sourceType: 'cup', sourceId: `cup:${week}:card`,
    seasonId: SEASON_CHAMPIONSHIP.id, grantedAt: at, isTest: false,
    items: [
      { rewardId: awardOutfit(card), kind: 'card', quantity: 1 },
      { rewardId: MONSTER_TRUCK_SKIN_ID, kind: 'skin', quantity: 1 },
    ],
  })
  expect(cupRewardGrants(committed, committed, at + 1, MONSTER_TRUCK_SKIN_ID)).toEqual([])
})

it('does not infer a skin or card from existing ownership or unrelated progress', () => {
  const initial = player()
  const card = award(WEEKLY_CUP_XP_START)
  const owned = grantRacerCard(initial, card)
  const unrelated = grantVehicleSkin(owned, MONSTER_TRUCK_SKIN_ID)
  expect(cupRewardGrants(owned, unrelated, at, MONSTER_TRUCK_SKIN_ID)).toEqual([])
  expect(cupRewardGrants(initial, owned, at)[0]).toMatchObject({
    sourceId: `cup:${card.week}:card`, items: [{ rewardId: awardOutfit(card), kind: 'card', quantity: 1 }],
  })
  expect(cupRewardGrants(initial, owned, at)[0]).not.toHaveProperty('seasonId')
})

it('records completion and only the incremental podium XP, with different stable sources', () => {
  const week = SEASON_CHAMPIONSHIP.weeks[1]
  const initial = player()
  const completed = grantWeeklyCupXp(initial, week)
  const settled = grantWeeklyCupXp(completed, week, { rank: 1, entrants: 100 })
  expect(cupRewardGrants(initial, completed, at)).toMatchObject([{
    sourceId: `cup:${week}:xp:completion`, seasonId: SEASON_CHAMPIONSHIP.id,
    items: [{ rewardId: 'career:xp', kind: 'xp', quantity: 250 }],
  }])
  expect(cupRewardGrants(completed, settled, at + 1)).toMatchObject([{
    sourceId: `cup:${week}:xp:settled`, seasonId: SEASON_CHAMPIONSHIP.id,
    items: [{ rewardId: 'career:xp', kind: 'xp', quantity: 750 }],
  }])
  expect(cupRewardGrants(settled, settled, at + 2)).toEqual([])
})

it('records a recovered settlement in full and omits a zero-bonus settlement', () => {
  const week = WEEKLY_CUP_XP_START
  const initial = player()
  const recovered = grantWeeklyCupXp(initial, week, { rank: 1, entrants: 100 })
  expect(cupRewardGrants(initial, recovered, at)).toMatchObject([{
    sourceId: `cup:${week}:xp:settled`, items: [{ kind: 'xp', quantity: 1000 }],
  }])
  const completed = grantWeeklyCupXp(initial, week)
  const common = grantWeeklyCupXp(completed, week, { rank: 26, entrants: 100 })
  expect(cupRewardGrants(completed, common, at)).toEqual([])
})

it('uses nominal season membership and keeps separate weeks distinct', () => {
  const initial = player()
  const week = SEASON_CHAMPIONSHIP.weeks[0]
  const next = grantWeeklyCupXp(grantWeeklyCupXp(initial, week), week + 28)
  const grants = cupRewardGrants(initial, next, at)
  expect(grants).toHaveLength(2)
  expect(grants[0]).toMatchObject({ seasonId: SEASON_CHAMPIONSHIP.id })
  expect(grants[1]).not.toHaveProperty('seasonId')
  expect(grants[0]?.sourceId).not.toBe(grants[1]?.sourceId)
})

it('rejects cross-account comparisons', () => {
  expect(() => cupRewardGrants(player(), createProgress('other', at), at)).toThrow('Cup reward owner changed.')
})

it('keeps rehearsal Cup grants separate and attributes private weeks to the rehearsal season', () => {
  const week = WEEKLY_CUP_XP_START
  const initial = player()
  const completed = grantWeeklyCupXp(initial, week)
  const runId = 'rehearsal-run'
  const [testGrant] = cupRewardGrants(initial, completed, at, undefined, runId)
  const [liveGrant] = cupRewardGrants(initial, completed, at)
  expect(testGrant).toMatchObject({ isTest: true, testRunId: runId, seasonId: SEASON_CHAMPIONSHIP.id,
    sourceType: 'cup', sourceId: `cup:${week}:xp:completion` })
  expect(testGrant?.id).not.toBe(liveGrant?.id)
  const card = grantRacerCard(initial, award(week))
  expect(cupRewardGrants(initial, card, at, MONSTER_TRUCK_SKIN_ID, runId)[0]).toMatchObject({
    isTest: true, testRunId: runId, items: [
      { kind: 'card', quantity: 1 }, { kind: 'skin', rewardId: MONSTER_TRUCK_SKIN_ID, quantity: 1 },
    ],
  })
})
