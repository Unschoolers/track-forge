// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { homeRacerRigSource } from '@/presentation/homeRacerRig'
import { awardOutfit, type RacerCardAward } from '@/domain/progression/racerCards'
import { winterCardOutfit } from '@/domain/progression/winterCards'

const own = (outfit: string) => ({ ownedOutfits: [outfit], equippedOutfits: { blue: outfit } })
const revision = 'a'.repeat(64)
const custom: RacerCardAward = { week: 30, car: 'blue', rank: 1, entrants: 100, revealed: true,
  racerReward: { id: 'champion', revision, label: 'Champion', avatar: { car: 'blue', rarity: 'Common' } } }

it('selects only the equipped Legendary edition, not the driven car or portrait', () => {
  expect(homeRacerRigSource(own('blue:podium-racer'))).toEqual({ kind: 'bundled', key: 'src/assets/avatars/s1-blue-legendary.webp' })
  const outfit = winterCardOutfit('yellow', 'Legendary')
  expect(homeRacerRigSource({ ownedOutfits: [outfit], equippedOutfits: { yellow: outfit } })).toEqual({
    kind: 'bundled', key: 'src/assets/seasonal/winter-legends-2026/cards/legendary/yellow.webp',
  })
  expect(homeRacerRigSource(own('blue:s1-common'))).toBeUndefined()
  expect(homeRacerRigSource({ ...own('blue:podium-racer'), ownedOutfits: [] })).toBeUndefined()
})

it('pins custom artwork to the released racer revision in its award', () => {
  expect(homeRacerRigSource({ ...own(awardOutfit(custom)), racerCards: [custom] })).toEqual({ kind: 'uploaded', id: 'champion', revision })
})

it('uses the real bundled source on Legendary custom rewards and never rigs a Common fallback', () => {
  const ref = custom.racerReward
  if (!ref) throw new Error('Missing test racer')
  const award: RacerCardAward = { ...custom, racerReward: { ...ref, bundledCards: { Legendary: { car: 'green', rarity: 'Legendary' } } } }
  const progress = { ...own(awardOutfit(award)), racerCards: [award] }
  expect(homeRacerRigSource(progress)).toEqual({ kind: 'bundled', key: 'src/assets/avatars/s1-green-legendary.webp' })
  expect(homeRacerRigSource({ ...progress, racerCards: [
    { ...award, racerReward: { ...ref, bundledCards: { Legendary: { car: 'red', rarity: 'Common' } } } },
  ] })).toBeUndefined()
})
