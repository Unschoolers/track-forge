// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { requireFixture } from '../fixtures/requireFixture'
import { CAR_IDS } from '@/domain/carId'
import { decodeProfileAvatar, profileAvatarOptions, selectProfileAvatar } from '@/domain/progression/profileAvatars'
import { newQuestLedger } from '@/domain/progression/quests'
import { decodeSeasonalQuestFeatures } from '@/domain/progression/seasonalQuest'
import { winterCard, winterCardOutfit, winterCardReveal } from '@/domain/progression/winterCards'
import { menuRacer } from '@/presentation/racerArtwork'
import { winterCardArtwork, winterPortrait } from '@/presentation/winterArtwork'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { createRacerCollectionModal, refreshRacerCollectionModal } from '@/ui/modals/racerCollectionModal'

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
  expect(modal.querySelector('.garage-card-viewer .racer-reveal[data-fullscreen="true"] .season-card-face img')?.getAttribute('src')).toBe(winterCardArtwork('blue', 'Legendary'))
  expect(modal.querySelector('.racer-reveal-card .racer-reveal-foil')).not.toBeNull()
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="collection-flip"]')).click()
  expect(modal.querySelector('.season-card-back .season-milestone strong')?.textContent).toBe('Level 4')
  expect(modal.querySelector('.season-card-back img')?.getAttribute('src')).toBe(winterPortrait('blue', 'Legendary'))
  expect(modal.querySelector('.racer-reveal')?.textContent).not.toMatch(/World #|Gifted/)
  modal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')?.click()
  expect(outfit).toHaveBeenCalledWith('blue', id)
})

it('previews without granting, rejects conflicting avatar metadata, and reserves pass IDs', () => {
  const card = winterCardReveal('yellow', 'Common', true)
  const preview = createRewardReveal(card, vi.fn())
  expect(preview.textContent).toContain('Preview only')
  expect(preview.querySelector('img')?.getAttribute('src')).toContain('yellow.webp')
  expect(preview.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')?.hidden).toBe(true)
  const id = winterCardOutfit('yellow', 'Common')
  expect(selectProfileAvatar({ profileAvatarId: id, ownedOutfits: [] })).toBeUndefined()
  expect(decodeProfileAvatar({ car: 'blue', edition: 'winter-legends-2026', rarity: 'Rare' })).toBeUndefined()
  expect(() => decodeSeasonalQuestFeatures([{ id: 'snow', title: 'Snow', startsAt: 1, endsAt: 100, activity: 'win', target: 1, outfitId: id }])).toThrow('Invalid seasonal')
})

it.each([
  ['blue', 'Blue', 1, 4],
  ['green', 'Green', 5, 8],
  ['red', 'Red', 9, 12],
  ['yellow', 'Yellow', 13, 16],
] as const)('flips both %s editions to the correct pass level and track without a Cup rank', (car, label, free, founder) => {
  for (const rarity of ['Common', 'Legendary'] as const) {
    const isFree = rarity === 'Common'
    const root = createRewardReveal(winterCardReveal(car, rarity, false), vi.fn())
    const front = requireFixture(root.querySelector('.racer-reveal-front'))
    const back = requireFixture(root.querySelector('.racer-reveal-back'))
    const flip = requireFixture(root.querySelector<HTMLButtonElement>('[data-action="collection-flip"]'))
    expect(front.getAttribute('data-season-outfit')).toBe(winterCardOutfit(car, rarity))
    expect(front.querySelector('.racer-reveal-caption')?.textContent).toBe(rarity)
    expect(back.getAttribute('aria-hidden')).toBe('true')
    requireFixture(root.querySelector<HTMLElement>('.racer-reveal-stage')).click()
    expect(front.getAttribute('aria-hidden')).toBe('true')
    expect(back.getAttribute('aria-hidden')).toBe('false')
    expect(back.querySelector('.season-back-heading strong')?.textContent).toBe(label)
    expect(back.querySelector('img')?.getAttribute('src')).toBe(winterPortrait(car, rarity))
    expect(back.querySelector('.season-milestone strong')?.textContent).toBe(`Level ${isFree ? free : founder}`)
    expect(back.querySelector('.season-milestone span')?.textContent).toBe(isFree ? 'Free track' : 'Advanced track')
    expect(back.querySelector('.season-dates')?.textContent).toBe('December 2026')
    expect(root.textContent).not.toMatch(/Cup|World #|Podiums|Best finish/)
    expect(flip.getAttribute('aria-label')).toBe('Show racer artwork')
    flip.click()
    expect(flip.getAttribute('aria-label')).toBe('Show season details')
    expect(front.getAttribute('aria-hidden')).toBe('false')
    expect(back.getAttribute('aria-hidden')).toBe('true')
  }
})

it('keeps event dates in previews and does not confuse an offline history with an absent receipt', async () => {
  const failure = new Error('Offline')
  const readHistory = vi.fn(async () => { throw failure })
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const options = { fullscreen: true, neutral: true, readHistory }
    const preview = createRewardReveal(winterCardReveal('yellow', 'Common', true), vi.fn(), undefined, false, options)
    expect(preview.querySelector('.season-dates')?.textContent).toMatch(/Dec 21, 2026.+Jan 17, 2027/)
    expect(readHistory).not.toHaveBeenCalled()
    const owned = createRewardReveal(winterCardReveal('yellow', 'Common', false), vi.fn(), undefined, false, options)
    expect(owned.querySelector('.season-dates')?.textContent).toBe('Loading acquisition date…')
    await vi.waitFor(() => expect(owned.querySelector('.season-dates')?.textContent).toBe('Acquisition date unavailable'))
    expect(warning).toHaveBeenCalledWith('Could not read season card acquisition date.', failure)
  } finally {
    warning.mockRestore()
  }
})

it('uses the published framing only on the matching collectible and preserves it when opening the card', async () => {
  const id = winterCardOutfit('green', 'Common')
  const other = winterCardOutfit('green', 'Legendary')
  const readCardFraming = async () => ({ revision: 5, cards: { [id]: { x: .125, y: -.25, scale: 1.1 } } })
  const modal = createRacerCollectionModal({ ledger: newQuestLedger(0), error: null, ownedOutfits: [id, other] }, { close: vi.fn(), readCardFraming })
  await Promise.resolve()
  const scenes = modal.querySelectorAll<HTMLElement>('[data-season-outfit]')
  expect(Array.from(scenes, scene => scene.dataset.seasonOutfit)).toEqual([other, id])
  expect(scenes[0]?.style.getPropertyValue('--driver-scale')).toBe('')
  expect(scenes[1]?.style.getPropertyValue('--driver-x')).toBe('12.5%')
  scenes[1]?.querySelector('button')?.click()
  await Promise.resolve()
  const front = modal.querySelector<HTMLElement>('.racer-reveal-front')
  expect(front?.style.getPropertyValue('--driver-y')).toBe('-25%')
  expect(front?.style.getPropertyValue('--driver-scale')).toBe('1.1')
})

it('retains the default scene and Home action when the framing service is offline', async () => {
  const id = winterCardOutfit('red', 'Legendary')
  const outfit = vi.fn()
  const failure = new Error('Offline')
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const modal = createRacerCollectionModal({ ledger: newQuestLedger(0), error: null, ownedOutfits: [id] }, {
      close: vi.fn(), outfit, readCardFraming: () => Promise.reject(failure),
    })
    modal.querySelector<HTMLButtonElement>(`[data-action="garage-reveal-seasonal-${id}"]`)?.click()
    await vi.waitFor(() => expect(warning).toHaveBeenCalledWith('Using bundled season card placement.', failure))
    expect(modal.querySelector<HTMLElement>('.racer-reveal-front')?.style.getPropertyValue('--driver-scale')).toBe('')
    modal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')?.click()
    expect(outfit).toHaveBeenCalledExactlyOnceWith('red', id)
  } finally {
    warning.mockRestore()
  }
})

it('rechecks ownership and writable access during inspection and clears only the featured artwork', () => {
  const id = winterCardOutfit('yellow', 'Legendary')
  const outfit = vi.fn()
  const state = { ledger: newQuestLedger(0), error: null, ownedOutfits: [id] }
  const modal = createRacerCollectionModal(state, { close: vi.fn(), outfit })
  const action = (name: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
  action(`garage-reveal-seasonal-${id}`)?.click()
  for (const access of [{ readOnly: true }, { unavailable: true }]) {
    refreshRacerCollectionModal(modal, { ...state, ...access }, null)
    const display = action('racer-reveal-equip')
    expect(display?.disabled).toBe(true)
    display?.click()
    expect(outfit).not.toHaveBeenCalled()
  }
  refreshRacerCollectionModal(modal, state, null)
  action('racer-reveal-equip')?.click()
  expect(outfit).toHaveBeenCalledWith('yellow', id)
  expect(modal.querySelector('.racer-reveal')).toBeNull()
  refreshRacerCollectionModal(modal, { ...state, equippedOutfits: { yellow: id } }, null)
  action('garage-clear-avatar')?.click()
  expect(outfit).toHaveBeenLastCalledWith('yellow', 'yellow:default')
  action(`garage-reveal-seasonal-${id}`)?.click()
  refreshRacerCollectionModal(modal, { ...state, ownedOutfits: [] }, null)
  expect(modal.querySelector('.racer-reveal')).toBeNull()
  expect(modal.querySelector('[data-season-outfit]')).toBeNull()
})
