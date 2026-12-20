import { expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/carId'
import { seasonalFeatureRegistry } from '@/domain/progression/seasonalFeatureRegistry'
import { SEASON_CHAMPIONSHIP } from '@/domain/race/seasonChampionship'
import { RED_FURY_CHALLENGE } from '@/domain/progression/liveChallenge'
import { vehicleSkinDefinition, VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { decodeSeasonalQuestFeatures } from '@/domain/progression/seasonalQuest'
import { racerCardRarity, racerCardOutfit, decodeRacerCardAwards } from '@/domain/progression/racerCards'
import { weeklyPlacementReward, placementRewardForCup } from '@/domain/progression/weeklyPlacementReward'
import { CUP_RANKING, decodeCupLeaderboard, PODIUM_CUP_START, WEEKLY_CUP_START, weeklyCup } from '@/domain/race/cupLeaderboard'
import { planEarlyCupAdvance } from '@/domain/race/cupEarlyAdvance'
import { WEEKLY_EVENTS, compileWeeklyEvents, weeklyCalendar } from '@/domain/race/weeklyEvents'

it('uses the actual production settlement for every registered special Cup placement', () => {
  for (const event of WEEKLY_EVENTS) {
    const week = Date.parse(`${event.date}T00:00:00Z`) / 86_400_000
    const podium = weeklyPlacementReward(week, 1, 100)
    expect(podium.cardOutfitId).toBe(racerCardOutfit(podium.award.car, 'Legendary'))
    expect(podium.skinId).toBe(event.extraReward?.skinId)
    if (event.extraReward) {
      const { topRank, skinId } = event.extraReward
      expect(weeklyPlacementReward(week, topRank, 100).skinId).toBe(skinId)
      const smallField = weeklyPlacementReward(week, topRank, 4)
      expect(smallField.skinId).toBe(skinId)
      expect(racerCardRarity(smallField.award.rank, smallField.award.entrants)).toBe("Legendary")
      expect(weeklyPlacementReward(week, 4, 4).skinId).toBeUndefined()
      expect(weeklyPlacementReward(week, topRank + 1, 100).skinId).toBeUndefined()
    }
    for (const [rank, rarity] of [[4, 'Super Rare'], [6, 'Rare'], [26, 'Common']] as const) {
      const reward = weeklyPlacementReward(week, rank, 100)
      expect(racerCardRarity(reward.award.rank, reward.award.entrants)).toBe(rarity)
      expect(reward.cardOutfitId).not.toContain('podium-racer')
      expect(reward.skinId).toBeUndefined()
    }
  }
})

it('preserves ranked Cup placement for the seasonal preview and rejects invalid standings', () => {
  const mine = { name: 'Preview player', car: 'blue', points: 30, timeMs: 90000, mine: true }
  const neighbor = { name: 'Preview rival', car: 'red', points: 30, timeMs: 89000, mine: false, rank: 3 }
  const board = { entries: [mine], personalBest: mine, personalRank: 4, totalPlayers: 100,
    neighbors: [neighbor], ranking: CUP_RANKING }
  const decoded = decodeCupLeaderboard(board)
  expect(decoded).toEqual(board)
  if (!decoded?.personalRank || !decoded.totalPlayers) throw new Error('Missing ranked placement')
  const reward = weeklyPlacementReward(PODIUM_CUP_START, decoded.personalRank, decoded.totalPlayers)
  expect(racerCardRarity(reward.award.rank, reward.award.entrants)).toBe('Super Rare')
  expect(reward.cardOutfitId).not.toContain('podium-racer')
  // Two faster times leave both tied finishers on the podium, even with four entrants.
  const tied = weeklyPlacementReward(PODIUM_CUP_START, 3, 4)
  expect(tied.award).toMatchObject({ rank: 3, entrants: 4 })
  expect(tied.cardOutfitId).toBe(racerCardOutfit(tied.award.car, 'Legendary'))
  expect(decodeCupLeaderboard({ ...board, personalRank: 101 })).toBeUndefined()
  expect(decodeCupLeaderboard({ ...board, neighbors: [{ ...neighbor, mine: true }] })).toBeUndefined()
  expect(decodeCupLeaderboard({ ...board, neighbors: undefined })).toBeUndefined()
})


it('rejects invalid quest preview time and target boundaries', () => {
  const event = { id: 'winter', title: 'Winter', startsAt: 1, endsAt: 2, activity: 'win', target: 1, outfitId: 'blue:winter' }
  expect(decodeSeasonalQuestFeatures([event])).toHaveLength(1)
  for (const invalid of [{ endsAt: 1 }, { startsAt: -1 }, { target: 0 }, { target: 1001 }, { title: ' ' }]) {
    expect(() => decodeSeasonalQuestFeatures([{ ...event, ...invalid }])).toThrow('Invalid seasonal event definition')
  }
})

it('keeps registered Cup events and reward skins linked to production definitions', () => {
  const registered = seasonalFeatureRegistry()
  expect(registered.find(feature => feature.kind === 'live-challenge')?.definition).toBe(RED_FURY_CHALLENGE)
  expect(registered.find(feature => feature.kind === 'season-championship')).toMatchObject({
    definition: SEASON_CHAMPIONSHIP, gifting: 'not-giftable',
  })
  for (const event of WEEKLY_EVENTS) {
    const week = Date.parse(`${event.date}T00:00:00Z`) / 86_400_000
    expect(weeklyCalendar.eventAt(week)).toBe(event)
    expect(registered.find(feature => feature.kind === 'weekly-cup' && feature.id === event.id)?.definition).toBe(event)
    if (!event.extraReward) continue
    expect(Object.hasOwn(VEHICLE_SKINS, event.extraReward.skinId)).toBe(true)
    const skin = vehicleSkinDefinition(event.extraReward.skinId)
    expect(skin.car).toBe(event.car)
    const wrongCar = CAR_IDS.find(car => car !== skin.car)
    if (!wrongCar) throw new Error('Missing alternate car')
    expect(() => compileWeeklyEvents([{ ...event, car: wrongCar }])).toThrow('Invalid extra podium reward')
  }
})

it('validates remote Cup awards and preserves placement through early advance', () => {
  const cup = { ...weeklyCup(WEEKLY_CUP_START), car: 'green' as const, reward: 'green:world-cup-racer', podiumReward: 'green:podium-racer' }
  const placement = placementRewardForCup(cup, 1, 100)
  const award = { ...placement.award, cupRevision: 'a'.repeat(64) }
  expect(decodeRacerCardAwards([award])).toEqual([award])
  expect(decodeRacerCardAwards([placement.award])).toBeUndefined()
  expect(decodeRacerCardAwards([{ ...award, cupRevision: 'bad' }])).toBeUndefined()
  expect(placement.cardOutfitId).toBe('green:s1-legendary')
  const previous = weeklyCup(PODIUM_CUP_START), next = weeklyCup(PODIUM_CUP_START + 7)
  const plan = planEarlyCupAdvance({ snapshot: previous, revision: 'a'.repeat(64) }, { snapshot: next, revision: 'b'.repeat(64) }, previous.startsAt + 86400000)
  expect(plan?.next.endsAt).toBe(next.endsAt)
  expect(placementRewardForCup(previous, 1, 1)).toEqual(weeklyPlacementReward(previous.week, 1, 1))
})

it('includes supplied quests once and rejects duplicate feature identifiers', () => {
  const quests = decodeSeasonalQuestFeatures([{ id: 'winter', title: 'Winter', startsAt: 1, endsAt: 100, activity: 'win', target: 2, outfitId: 'blue:winter', rarity: 'Rare' }])
  expect(seasonalFeatureRegistry(quests).filter(feature => feature.kind === 'seasonal-quest')).toEqual(quests)
  expect(() => seasonalFeatureRegistry([...quests, ...quests])).toThrow('Duplicate seasonal feature: seasonal-quest:winter')
})
