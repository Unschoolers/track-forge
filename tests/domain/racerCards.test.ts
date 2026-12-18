import { describe, expect, it } from 'vitest'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { awardOutfit, decodeRacerCardAwards, racerCardRarity } from '@/domain/progression/racerCards'

describe('Weekly Cup card tiers', () => {
  it('scales rewards to the field with podium taking priority', () => {
    expect([3, 4, 50, 51, 250, 251].map(rank => racerCardRarity(rank, 1000)))
      .toEqual(['Legendary', 'Super Rare', 'Super Rare', 'Rare', 'Rare', 'Common'])
    expect(racerCardRarity(4, 15)).toBe('Common')
    expect(racerCardRarity(4, 16)).toBe('Rare')
  })
})

it('preserves validated racer references and stable ownership across placements', () => {
  const racerReward = { id: 'nova', revision: 'a'.repeat(64), label: 'Nova', avatar: { id: 'portrait', revision: 'b'.repeat(64) } }
  const award = { week: PODIUM_CUP_START, car: 'red' as const, rank: 1, entrants: 10, revealed: false, cupRevision: 'c'.repeat(64), racerReward }
  expect(decodeRacerCardAwards([award])).toEqual([award])
  expect(awardOutfit(award)).toBe(awardOutfit({ ...award, car: 'green' }))
  expect(awardOutfit(award)).not.toBe(awardOutfit({ ...award, rank: 10 }))
  expect(decodeRacerCardAwards([{ ...award, racerReward: { ...racerReward, id: '../bad' } }])).toBeUndefined()
  expect(decodeRacerCardAwards([{ ...award, cupRevision: undefined }])).toBeUndefined()
})
