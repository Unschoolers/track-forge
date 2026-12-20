import type { CardFraming, SeasonCardFraming } from '@/domain/progression/seasonCardFraming'
import { winterCardOutfit } from '@/domain/progression/winterCards'
import type { ForgeReward } from '@/domain/progression/forgePass'
import { winterCardArtwork } from '@/presentation/winterArtwork'
import { element } from '@/ui/dom'
import '@/styles/season-cards.css'

const PERCENT = 100
export type ReadFraming = () => Promise<SeasonCardFraming>

export function applySeasonCardScene(scene: HTMLElement, art: HTMLImageElement, outfitId: string): void {
  scene.dataset.edition = 'winter'
  scene.dataset.seasonOutfit = outfitId
  art.classList.add('season-driver')
  art.draggable = false
}

export function positionDriver(scene: HTMLElement, framing: CardFraming): void {
  scene.style.setProperty('--driver-x', `${framing.x * PERCENT}%`)
  scene.style.setProperty('--driver-y', `${framing.y * PERCENT}%`)
  scene.style.setProperty('--driver-scale', String(framing.scale))
}

/** Only update this render's card nodes. A late read cannot reposition a new view or editor draft. */
export function showPublishedFraming(view: HTMLElement, read?: ReadFraming): void {
  const scenes = view.querySelectorAll<HTMLElement>('[data-season-outfit]')
  if (!read || !scenes.length) return
  void read().then(({ cards }) => {
    for (const scene of scenes) {
      const framing = cards[scene.dataset.seasonOutfit ?? '']
      if (framing) positionDriver(scene, framing)
    }
  }).catch(error => console.warn('Using bundled season card placement.', error))
}

export function seasonThumbnail(card: Extract<ForgeReward, { kind: 'card' }>): HTMLElement {
  const scene = element('span', 'season-mini')
  scene.dataset.rarity = card.rarity
  const art = element('img')
  art.src = winterCardArtwork(card.car, card.rarity)
  art.alt = ''
  art.loading = 'lazy'
  applySeasonCardScene(scene, art, winterCardOutfit(card.car, card.rarity))
  scene.append(art)
  return scene
}
