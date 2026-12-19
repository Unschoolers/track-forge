import { expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/carId'
import { PAINT_IDS } from '@/domain/progression/carPaint'
import { giftCandidates } from '@/domain/progression/giftCatalog'
import { RACER_CARD_RARITIES, racerCardOutfit } from '@/domain/progression/racerCards'
import { CAREER_REACTIONS } from '@/domain/progression/reactionLoadout'
import { decodeSeasonalQuestFeatures } from '@/domain/progression/seasonalQuest'
import { MONSTER_TRUCK_SKIN_ID, VINTAGE_SKIN_ID } from '@/domain/progression/vehicleSkins'

it('derives gift candidates from registered reward identities without inventing event rewards', () => {
  const candidates = giftCandidates()
  expect(candidates.filter(item => item.kind === 'vehicle-skin').map(item => item.id))
    .toEqual([VINTAGE_SKIN_ID, MONSTER_TRUCK_SKIN_ID])
  expect(candidates.filter(item => item.kind === 'racer-card').map(item => item.id).sort())
    .toEqual(CAR_IDS.flatMap(car => RACER_CARD_RARITIES.map(rarity => racerCardOutfit(car, rarity))).sort())
  expect(candidates.filter(item => item.kind === 'paint-can').map(item => item.id)).toEqual(PAINT_IDS)
  expect(candidates.filter(item => item.kind === 'reaction').map(item => item.id)).toEqual(Object.keys(CAREER_REACTIONS))
  expect(candidates.filter(item => item.kind === 'random-spray-can')).toEqual([
    { kind: 'random-spray-can', id: 'random', availability: 'available' },
  ])
  expect(new Set(candidates.map(item => item.kind))).toEqual(
    new Set(['vehicle-skin', 'racer-card', 'paint-can', 'random-spray-can', 'reaction']),
  )
  expect(candidates.filter(item => item.kind === 'vehicle-skin' || item.kind === 'racer-card')
    .every(item => item.availability === 'after-release')).toBe(true)
  expect(candidates.filter(item => item.kind === 'reaction').every(item => item.availability === 'available')).toBe(true)
})

it('uses the configured seasonal avatar identity and honors an explicit exclusion', () => {
  const quests = decodeSeasonalQuestFeatures([
    { id: 'winter', title: 'Winter', startsAt: 1, endsAt: 100, activity: 'win', target: 2, outfitId: 'blue:winter', rarity: 'Rare' },
    { id: 'winter-repeat', title: 'Winter repeat', startsAt: 101, endsAt: 200, activity: 'win', target: 2, outfitId: 'blue:winter' },
  ])
  expect(giftCandidates(quests).filter(item => item.kind === 'avatar')).toEqual([
    { kind: 'avatar', id: 'blue:winter', availability: 'after-release' },
  ])
  expect(giftCandidates(quests.map(quest => ({ ...quest, gifting: 'not-giftable' })))
    .filter(item => item.kind === 'avatar')).toEqual([])
})
