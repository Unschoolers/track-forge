import { describe, expect, it } from 'vitest'
import { racerCardRarity } from '@/domain/progression/racerCards'

describe('Weekly Cup card tiers', () => {
  it('scales rewards to the field with podium taking priority', () => {
    expect([3, 4, 50, 51, 250, 251].map(rank => racerCardRarity(rank, 1000)))
      .toEqual(['Legendary', 'Super Rare', 'Super Rare', 'Rare', 'Rare', 'Common'])
    expect(racerCardRarity(4, 15)).toBe('Common')
    expect(racerCardRarity(4, 16)).toBe('Rare')
  })
})
