import { winterPortrait } from '@/presentation/winterArtwork'
import { decodeProfileAvatar, type ProfileAvatar } from '@/domain/progression/profileAvatars'
import { starterAvatarArtwork } from '@/presentation/starterAvatarArtwork'
import { racerPortrait, racerRewardPortrait } from '@/presentation/racerArtwork'
import { element } from '@/ui/dom'

function portraitArtwork(avatar: ProfileAvatar): string | undefined {
  if ('starterId' in avatar) return starterAvatarArtwork(avatar.starterId)
  if (avatar.edition && (avatar.rarity === 'Common' || avatar.rarity === 'Legendary')) return winterPortrait(avatar.car, avatar.rarity)
  if (avatar.racerReward) return racerRewardPortrait(avatar.racerReward, avatar.rarity)
  return racerPortrait(avatar.car, avatar.rarity)
}

export function createRacerPortrait(name: string, picture?: ProfileAvatar, artworkOverride?: string): HTMLElement {
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase() ?? '?'
  const avatar = element('span', 'racer-portrait cup-leaderboard-avatar', initial)
  avatar.setAttribute('aria-hidden', 'true')
  const valid = decodeProfileAvatar(picture)
  const src = valid && portraitArtwork(valid)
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

