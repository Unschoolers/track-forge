// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { createRacerReveal } from '@/ui/components/racerReveal'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { racerArtwork } from '@/presentation/racerArtwork'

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
