import { decodeProfileAvatar, type ProfileAvatar } from '@/domain/progression/profileAvatars'
import { starterAvatarArtwork } from '@/presentation/starterAvatarArtwork'
import { racerPortrait, racerRewardPortrait } from '@/presentation/racerArtwork'
import { element } from '@/ui/dom'

export function createRacerPortrait(name: string, picture?: ProfileAvatar, artworkOverride?: string): HTMLElement {
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase() ?? '?'
  const avatar = element('span', 'racer-portrait cup-leaderboard-avatar', initial)
  avatar.setAttribute('aria-hidden', 'true')
  const valid = decodeProfileAvatar(picture)
  const src = valid && ('starterId' in valid ? starterAvatarArtwork(valid.starterId) : (valid.racerReward ? racerRewardPortrait(valid.racerReward, valid.rarity) : racerPortrait(valid.car, valid.rarity)))
  if (valid && src) {
    const image = element('img', 'racer-portrait-image cup-leaderboard-portrait')
    image.alt = ''
    image.loading = 'lazy'
    image.decoding = 'async'
    avatar.dataset.rarity = valid.rarity
    image.addEventListener('error', () => {
      delete avatar.dataset.rarity
      avatar.textContent = initial
    }, { once: true })
    avatar.replaceChildren(image)
    image.src = artworkOverride ?? src
  }
  return avatar
}

