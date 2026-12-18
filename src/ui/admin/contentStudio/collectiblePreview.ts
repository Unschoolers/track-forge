import '@/styles/player-topper.css'
import '@/styles/results-menu.css'
import '@/styles/racer-preview.css'
import type { StudioContent } from '@/domain/contentStudio/catalog'
import { DEFAULT_PLAYER_IDENTITY } from '@/application/multiplayer/playerIdentity'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { RACER_CARD_FEATURES } from '@/domain/progression/racerCards'
import type { RewardReveal } from '@/domain/progression/rewardReveal'
import { createRaceReaction } from '@/ui/components/raceReaction'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { createTopperMarker } from '@/ui/components/playerTopperPicker'
import { createUiSurface, element } from '@/ui/dom'
import './collectiblePreview.css'

const FULL_PERCENT = 100

/** A purely presentational preview; it never creates or equips an award. */
export function createStudioCollectiblePreview(content: StudioContent): HTMLElement {
  const root = createUiSurface('section', 'studio-collectible-preview', 'artwork')
  root.setAttribute('aria-label', `${content.label} preview`)
  const artwork = content.artwork.type === 'upload' ? content.artwork.dataUrl : undefined
  if (content.kind === 'avatar' || content.kind === 'racer-card') {
    const base = { car: content.car, rarity: content.rarity, preview: true, revealed: false } as const
    const reward: RewardReveal = content.kind === 'racer-card'
      ? { ...base, kind: 'card', award: { ...RACER_CARD_FEATURES[content.rarity].preview, car: content.car, week: PODIUM_CUP_START, revealed: false } }
      : { ...base, kind: 'avatar', outfitId: '', label: content.label }
    const reveal = createRewardReveal(reward, () => {}, undefined, false, { fullscreen: false, neutral: false, ...(artwork ? { artworkOverride: artwork } : {}) })
    root.append(reveal)
    if (content.kind === 'avatar') root.append(createRacerPortrait(content.label, { car: content.car, rarity: content.rarity }, artwork))
  } else {
    const visual = content.kind === 'reaction' ? createRaceReaction('smile') : createTopperMarker(DEFAULT_PLAYER_IDENTITY)
    visual.setAttribute('role', 'img')
    visual.setAttribute('aria-label', content.label)
    visual.removeAttribute('aria-hidden')
    if (artwork) {
      visual.classList.add('studio-uploaded-sprite')
      visual.style.backgroundImage = `url("${artwork}")`
      const frames = Math.max(1, content.frames ?? 1)
      visual.style.backgroundSize = `${frames * FULL_PERCENT}% 100%`
      visual.style.backgroundPosition = '0% 0%'
      visual.style.setProperty('--studio-frames', String(frames))
      visual.style.setProperty('--studio-duration', `${frames / Math.max(1, content.fps ?? 1)}s`)
      visual.style.setProperty('--studio-end', `${frames > 1 ? frames * FULL_PERCENT / (frames - 1) : 0}%`)
    }
    root.append(visual, element('span', undefined, content.label))
  }
  return root
}
