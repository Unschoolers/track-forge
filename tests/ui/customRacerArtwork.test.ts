// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { createRacerReveal } from '@/ui/components/racerReveal'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { racerArtwork, racerPortrait, racerRewardArtwork, racerRewardPortrait } from '@/presentation/racerArtwork'
import { starterAvatarArtwork } from '@/presentation/starterAvatarArtwork'

it('uses published rarity artwork in a reveal and falls back when unavailable', () => {
  const award = { week: PODIUM_CUP_START, car: 'blue' as const, rank: 4, entrants: 100, revealed: true,
    racerReward: { id: 'night-racer', revision: 'a'.repeat(64), label: 'Night Racer', avatar: { id: 'portrait', revision: 'b'.repeat(64) } } }
  const reveal = createRacerReveal('blue', () => {}, award)
  const image = reveal.querySelector('img')
  if (!image) throw new Error('Missing card artwork')
  expect(image.getAttribute('src')).toContain(`/trackforge/racer-art/night-racer/${'a'.repeat(64)}/super-rare`)
  image.dispatchEvent(new Event('error'))
  expect(image.getAttribute('src')).toBe(racerArtwork('blue', 'Super Rare'))
})

it('renders bundled cards and tier-specific avatars while retaining base fallback', () => {
  const ref = { id: 'night-racer', revision: 'a'.repeat(64), label: 'Night Racer',
    avatar: { starterId: 'starter:street-racer' },
    avatarVariants: { Rare: { id: 'rare-avatar', revision: 'b'.repeat(64) }, Legendary: { car: 'green' as const, rarity: 'Legendary' as const } },
    bundledCards: { Common: { car: 'red' as const, rarity: 'Common' as const }, Legendary: { car: 'green' as const, rarity: 'Legendary' as const } } }
  expect(racerRewardArtwork(ref, 'Common')).toBe(racerArtwork('red', 'Common'))
  expect(racerRewardArtwork(ref, 'Legendary')).toBe(racerArtwork('green', 'Legendary'))
  expect(racerRewardArtwork(ref, 'Rare')).toContain('/rare')
  expect(racerRewardPortrait(ref, 'Common')).toBe(starterAvatarArtwork('starter:street-racer'))
  expect(racerRewardPortrait(ref, 'Rare')).toContain(`/trackforge/racer-art/night-racer/${'a'.repeat(64)}/avatar-rare`)
  expect(racerRewardPortrait(ref, 'Legendary')).toBe(racerPortrait('green', 'Legendary'))
  expect(racerRewardPortrait({ ...ref, avatar: { id: 'base', revision: 'b'.repeat(64) } }, 'Common')).toContain('/avatar')
})
