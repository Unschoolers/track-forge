import blue from '@/assets/avatars/s1-blue-legendary.webp'
import green from '@/assets/avatars/s1-green-legendary.webp'
import red from '@/assets/avatars/s1-red-legendary.webp'
import yellow from '@/assets/avatars/s1-yellow-legendary.webp'
import type { CarId } from '@/domain/carId'
import { racerArtwork } from '@/presentation/racerArtwork'
import { element, createUiSurface } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

const alternate = { blue, red, green, yellow }
const rarities = ['Common', 'Rare', 'Super Rare', 'Legendary'] as const

export function createRacerReveal(car: CarId, close: () => void): HTMLElement {
  const root = createUiSurface('section', 'racer-reveal', 'artwork')
  root.setAttribute('aria-label', 'Sample card reveal')
  const tier = element('select')
  const picker = element('label', 'setup-label', 'Sample rarity')
  for (const rarity of rarities) {
    const option = element('option', undefined, rarity)
    option.value = rarity
    tier.append(option)
  }
  tier.value = 'Legendary'
  picker.append(tier)
  const stage = element('div', 'racer-reveal-stage')
  const card = createUiSurface('div', 'racer-reveal-card', 'artwork')
  const back = element('div', 'racer-reveal-back', 'TRACK FORGE')
  const front = element('div', 'racer-reveal-front')
  const foil = element('span', 'racer-reveal-foil')
  foil.setAttribute('aria-hidden', 'true')
  const art = element('img')
  art.draggable = false
  art.alt = ''
  const caption = element('strong', 'racer-reveal-caption')
  front.append(foil, art, caption)
  card.append(back, front)
  stage.append(card)
  const status = element('p', 'modal-subtitle')
  status.setAttribute('aria-live', 'polite')
  function reveal(skip = false): void {
    if (card.dataset.revealed === 'true' && !skip) { reset(); return }
    card.dataset.instant = String(skip)
    card.dataset.revealed = 'true'
    status.textContent = car[0]!.toUpperCase() + car.slice(1) + ' Racer · ' + tier.value + ' · World #3 (sample)'
    flip.textContent = 'Replay'
    skipButton.hidden = true
  }
  function reset(): void {
    card.dataset.instant = 'true'
    card.dataset.revealed = 'false'
    card.dataset.rarity = tier.value
    art.src = tier.value === 'Legendary' ? alternate[car] : racerArtwork(car)
    caption.textContent = tier.value
    status.textContent = 'Preview only'
    flip.textContent = 'Tap to reveal'
    skipButton.hidden = false
  }
  const flip = createMenuAction('Tap to reveal', 'racer-reveal-flip', () => reveal())
  const skipButton = createMenuAction('Skip', 'racer-reveal-skip', () => reveal(true))
  const actions = element('div', 'racer-reveal-actions')
  actions.append(flip, skipButton, createMenuAction('Back to profile', 'racer-reveal-close', close))
  tier.addEventListener('change', reset)
  root.append(picker, stage, status, actions)
  reset()
  return root
}
