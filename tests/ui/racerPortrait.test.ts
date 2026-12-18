// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { starterAvatarArtwork } from '@/presentation/starterAvatarArtwork'
import type { RacerCardRarity } from '@/domain/progression/racerCards'

describe('racer portraits', () => {
  it.each(['Common', 'Rare', 'Super Rare', 'Legendary'] as RacerCardRarity[])('marks the %s ring', rarity => {
    const portrait = createRacerPortrait('Alex', { car: 'blue', rarity })
    expect(portrait.dataset.rarity).toBe(rarity)
    expect(portrait.querySelector('img')?.loading).toBe('lazy')
  })

  it('renders starter artwork', () => {
    const portrait = createRacerPortrait('Alex', { starterId: 'starter:street-racer', rarity: 'Common' })
    expect(portrait.querySelector('img')?.getAttribute('src')).toBe(starterAvatarArtwork('starter:street-racer'))
    expect(portrait.dataset.rarity).toBe('Common')
  })

  it('falls back to an initial for missing, invalid, and failed artwork', () => {
    expect(createRacerPortrait(' Alex ').textContent).toBe('A')
    expect(createRacerPortrait(' ', { starterId: 'invalid', rarity: 'Common' }).textContent).toBe('?')
    const portrait = createRacerPortrait('Alex', { car: 'blue', rarity: 'Rare' })
    portrait.querySelector('img')?.dispatchEvent(new Event('error'))
    expect(portrait.textContent).toBe('A')
    expect(portrait.dataset.rarity).toBeUndefined()
  })
})
