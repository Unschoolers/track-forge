import type { CupRacerAvatar } from '@/domain/race/cupLeaderboard'
import { racerPortrait } from '@/presentation/racerArtwork'
import { element } from '@/ui/dom'

export function createRacerPortrait(name: string, picture?: CupRacerAvatar): HTMLElement {
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase() ?? '?'
  const avatar = element('span', 'racer-portrait cup-leaderboard-avatar', initial)
  avatar.setAttribute('aria-hidden', 'true')
  if (picture) {
    const image = element('img', 'racer-portrait-image cup-leaderboard-portrait')
    image.alt = ''
    image.loading = 'lazy'
    image.decoding = 'async'
    avatar.dataset.rarity = picture.rarity
    image.addEventListener('error', () => {
      delete avatar.dataset.rarity
      avatar.textContent = initial
    }, { once: true })
    avatar.replaceChildren(image)
    image.src = racerPortrait(picture.car, picture.rarity)
  }
  return avatar
}

