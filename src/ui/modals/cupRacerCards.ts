import type { RacerRef } from '@/domain/contentStudio/racers'
import { RACER_CARD_FEATURES, RACER_CARD_RARITIES } from '@/domain/progression/racerCards'
import type { CarId } from '@/domain/carId'
import { cupRacerArtwork } from '@/presentation/cupRacerArtwork'
import { cardRewardReveal } from '@/domain/progression/rewardReveal'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { createUiSurface, element } from '@/ui/dom'

/** Read-only previews use the same card faces as rewards and never create awards. */
export function createCupRacerCards(car: CarId, week: number, racer?: RacerRef): HTMLElement {
  const gallery = createUiSurface('section', 'cup-racer-preview-gallery', 'artwork')
  gallery.setAttribute('aria-label', 'Cup racer card previews')
  gallery.append(element('p', 'cup-format-note', 'Preview all four card rarities for this Cup.'))
  const cards = element('div', 'cup-racer-preview-grid')
  for (const rarity of RACER_CARD_RARITIES) {
    const sample = RACER_CARD_FEATURES[rarity].preview
    const reward = cardRewardReveal({ ...sample, car, week, revealed: true, ...(racer ? { racerReward: racer } : {}) }, true)
    const face = createRewardReveal(reward, () => undefined, undefined, false, {
      fullscreen: false, neutral: true, ...(racer ? { artworkOverride: cupRacerArtwork(racer, week, rarity) } : {}),
    })
    face.classList.add('racer-card-preview')
    face.querySelector('.racer-reveal-actions')?.remove()
    face.querySelector('.modal-subtitle')?.remove()
    const art = face.querySelector('img')
    if (art) {
      art.alt = `${racer?.label ?? car} ${rarity} racer card`
      if (racer) art.addEventListener('error', () => {
        art.hidden = true
        art.parentElement?.append(element('span', 'cup-racer-art-unavailable', 'Artwork unavailable'))
      }, { once: true })
    }
    const card = createUiSurface('article', 'cup-racer-preview-card', 'artwork')
    card.dataset.rarity = rarity
    card.append(face, element('strong', 'cup-racer-preview-label', rarity))
    cards.append(card)
  }
  gallery.append(cards)
  return gallery
}
