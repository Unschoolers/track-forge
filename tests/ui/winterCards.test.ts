// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { CAR_IDS } from '@/domain/carId'
import { decodeProfileAvatar, profileAvatarOptions, selectProfileAvatar } from '@/domain/progression/profileAvatars'
import { newQuestLedger } from '@/domain/progression/quests'
import { decodeSeasonalQuestFeatures } from '@/domain/progression/seasonalQuest'
import { winterCard, winterCardOutfit, winterCardReveal } from '@/domain/progression/winterCards'
import { menuRacer } from '@/presentation/racerArtwork'
import { winterCardArtwork, winterPortrait } from '@/presentation/winterArtwork'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { createRacerCollectionModal } from '@/ui/modals/racerCollectionModal'

it('pairs eight distinct edition portraits with their own cards without requiring any Cup placement', () => {
  const portraits = new Set<string>()
  const artwork = new Set<string>()
  for (const car of CAR_IDS) {
    for (const rarity of ['Common', 'Legendary'] as const) {
      const id = winterCardOutfit(car, rarity)
      const progress = { ownedOutfits: [id], profileAvatarId: id, equippedOutfits: { [car]: id } }
      const avatar = selectProfileAvatar(progress)
      expect(decodeProfileAvatar(avatar)).toEqual({ car, rarity, edition: 'winter-legends-2026' })
      const image = createRacerPortrait('Driver', avatar).querySelector('img')
      expect(image?.getAttribute('src')).toBe(winterPortrait(car, rarity))
      expect(menuRacer(progress)?.artwork).toBe(winterCardArtwork(car, rarity))
      portraits.add(winterPortrait(car, rarity))
      artwork.add(winterCardArtwork(car, rarity))
    }
  }
  expect(portraits.size).toBe(8)
  expect(artwork.size).toBe(8)
  expect(new Set([...portraits, ...artwork]).size).toBe(16)
})

it('keeps an original card and its winter edition distinct and lets the player display the latter', () => {
  const id = winterCardOutfit('blue', 'Legendary')
  const outfit = vi.fn()
  const earned = winterCard(id)
  if (!earned) throw new Error('Missing Winter card')
  const progress = { ledger: newQuestLedger(0), error: null, ownedOutfits: ['blue:s1-legendary', id], avatarRewards: [earned] }
  const modal = createRacerCollectionModal(progress, { close: vi.fn(), outfit })
  const options = profileAvatarOptions(progress).map(option => option.id)
  expect(options).toEqual(expect.arrayContaining(['blue:s1-legendary', id]))
  expect(options).not.toContain(winterCardOutfit('blue', 'Common'))
  const tile = modal.querySelector<HTMLButtonElement>(`[data-action="garage-reveal-seasonal-${id}"]`)
  modal.querySelector<HTMLButtonElement>('[data-action="collection-category-season"]')?.click()
  expect(modal.querySelector('[data-action="collection-category-season"]')?.getAttribute('aria-pressed')).toBe('true')
  expect(tile?.closest<HTMLElement>('.racer-collection-card')?.hidden).toBe(false)
  expect(tile?.querySelector('img')?.getAttribute('src')).toBe(winterCardArtwork('blue', 'Legendary'))
  tile?.click()
  expect(modal.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Legendary')
  expect(modal.querySelector('.racer-reveal-front img')?.getAttribute('src')).toBe(winterCardArtwork('blue', 'Legendary'))
  expect(modal.querySelector('.racer-reveal')?.textContent).not.toMatch(/World #|Gifted/)
  modal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')?.click()
  expect(outfit).toHaveBeenCalledWith('blue', id)
})

it('previews without granting, rejects conflicting avatar metadata, and reserves pass IDs', () => {
  const card = winterCardReveal('yellow', 'Common', true)
  const preview = createRewardReveal(card, vi.fn())
  expect(preview.textContent).toContain('Preview only')
  expect(preview.querySelector('img')?.getAttribute('src')).toContain('yellow-purple.webp')
  expect(preview.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')?.hidden).toBe(true)
  const id = winterCardOutfit('yellow', 'Common')
  expect(selectProfileAvatar({ profileAvatarId: id, ownedOutfits: [] })).toBeUndefined()
  expect(decodeProfileAvatar({ car: 'blue', edition: 'winter-legends-2026', rarity: 'Rare' })).toBeUndefined()
  expect(() => decodeSeasonalQuestFeatures([{ id: 'snow', title: 'Snow', startsAt: 1, endsAt: 100, activity: 'win', target: 1, outfitId: id }])).toThrow('Invalid seasonal')
})
