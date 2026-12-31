import { GAME_NAME } from '@/domain/gameBrand'
import '@/styles/winter-flurry.css'
import '@/styles/racer-card-foil.css'
import { FORGE_PASS, forgeCardSlot } from '@/domain/progression/forgePass'
import { winterCard } from '@/domain/progression/winterCards'
import { winterCardArtwork } from '@/presentation/winterArtwork'
import { applySeasonCardScene } from './seasonCardScene'
import { seasonCardBack, seasonCardTitle, type ReadSeasonCardHistory, type SeasonCardPlacement } from './seasonCardBack'
import { attachCardFlip } from './cardFlip'
import type { RacerCardAward } from '@/domain/progression/racerCards'
import type { RewardReveal } from '@/domain/progression/rewardReveal'
import { racerArtwork, racerRewardArtwork, setRacerImage } from '@/presentation/racerArtwork'
import { element, createUiSurface } from '@/ui/dom'
import { applyRacerTint } from './racerTint'
import { attachCollectionStats } from './collectionStats'

interface CardOptions {
  collected: boolean
  celebrating: boolean
  artworkOverride?: string
  seasonCard?: SeasonCardPlacement
  history?: readonly RacerCardAward[]
  readHistory?: ReadSeasonCardHistory | undefined
}

export function createCardFoil(): HTMLElement {
  const foil = element('span', 'racer-reveal-foil')
  foil.setAttribute('aria-hidden', 'true')
  return foil
}

function createCardFront(rarity: string, collected: boolean, winter: boolean) {
  const front = element('div', 'racer-reveal-front')
  const foil = createCardFoil()
  const art = element('img')
  art.draggable = false
  art.alt = ''
  const caption = element('strong', 'racer-reveal-caption')
  const badge = element('span', 'racer-card-rank')
  if (collected || winter) {
    const scene = createUiSurface('div', winter ? 'season-card-face' : 'collection-card-scene', 'artwork')
    const metadata = element('div', 'racer-collection-metadata')
    metadata.append(caption, badge)
    scene.append(foil, art, metadata)
    front.dataset.rarity = rarity
    front.append(scene)
  } else front.append(foil, art, caption, badge)
  return { front, art, caption, badge }
}

function createCardBack(seasonTitle: string | undefined) {
  const back = element('div', 'racer-reveal-back')
  back.classList.add('reward-card-back')
  const title = element('span', 'reward-card-back-title', GAME_NAME)
  const seal = element('span', 'reward-card-seal')
  const logo = element('img', 'reward-card-logo')
  logo.src = `${import.meta.env.BASE_URL}icons/wheeligans-mark.png`
  logo.alt = ''
  logo.draggable = false
  seal.append(logo)
  back.append(title, seal)
  if (seasonTitle) back.append(element('span', 'reward-card-back-edition', seasonTitle))
  return back
}

function setRewardArt(art: HTMLImageElement, reward: RewardReveal, winter: ReturnType<typeof winterCard>, artworkOverride?: string) {
  const { car, rarity } = reward
  const fallback = winter ? winterCardArtwork(winter.car, winter.rarity) : racerArtwork(car, rarity)
  const custom = reward.kind === 'card' && reward.award.racerReward
  const src = custom ? racerRewardArtwork(custom, rarity) : fallback
  setRacerImage(art, reward.preview && artworkOverride ? artworkOverride : src, fallback)
}

function rewardCardBadgeText(reward: RewardReveal, seasonTitle: string | undefined): string {
  return reward.kind === 'card' ? (reward.preview ? 'Example #' : 'World #') + reward.award.rank : seasonTitle ?? 'Avatar'
}

/** The same physical card is used for reveals, previews and fullscreen inspection. */
export function createRacerCard(reward: RewardReveal, options: CardOptions) {
  const { collected, celebrating } = options
  const { rarity } = reward
  const winter = reward.kind === 'avatar' ? winterCard(reward.outfitId) : undefined
  const placement = winter ? options.seasonCard ?? { season: FORGE_PASS, ...forgeCardSlot(winter.car, winter.rarity) } : undefined
  const seasonTitle = placement && seasonCardTitle(placement)
  const stage = element('div', 'racer-reveal-stage')
  const card = createUiSurface('div', 'racer-reveal-card', 'artwork')
  const back = createCardBack(seasonTitle)
  const { front, art, caption, badge } = createCardFront(rarity, collected, Boolean(winter))
  if (winter) applySeasonCardScene(front, art, winter.outfitId)
  if (winter && rarity === 'Legendary') front.append(element('span', 'winter-flurry'))
  card.append(front, back)
  stage.append(card)
  attachRevealTilt(stage, card)
  card.dataset.rarity = rarity
  setRewardArt(art, reward, winter, options.artworkOverride)
  if (collected && !winter) applyRacerTint(art, card)
  caption.textContent = rarity
  badge.textContent = rewardCardBadgeText(reward, seasonTitle)
  if (winter && placement && reward.revealed && !celebrating) attachCardFlip(stage, seasonCardBack(winter, placement, reward.preview, options.readHistory), 'Show season details', !reward.preview)
  if (collected && reward.kind === 'card' && options.history) attachCollectionStats(stage, reward.award, options.history)
  return { stage, card, front, back, winter, placement, seasonTitle }
}

// Full travel from one edge of the card to the opposite edge.
const TILT_DEGREES = { x: 16, y: 20 }
const FOIL_TRAVEL_PERCENT = { x: 44, y: 30 }

function centeredOffset(offset: number, size: number): number {
  const center = .5
  return Math.max(-center, Math.min(center, offset / size - center))
}

function attachRevealTilt(stage: HTMLElement, card: HTMLElement): void {
  function tilt(event: PointerEvent): void {
    if (stage.hasAttribute('data-editing') || card.hasAttribute('data-stats') || (event.target instanceof Element && event.target.closest('button'))) return
    if (card.dataset.revealed !== 'true' || (event.pointerType !== 'mouse' && !event.buttons)) return
    const bounds = stage.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    const x = centeredOffset(event.clientX - bounds.left, bounds.width)
    const y = centeredOffset(event.clientY - bounds.top, bounds.height)
    if (!card.dataset.inspecting) card.style.setProperty('--foil-sweep', 'none')
    card.dataset.inspecting = 'true'
    card.style.setProperty('--card-tilt-x', `${-y * TILT_DEGREES.x}deg`)
    card.style.setProperty('--card-tilt-y', `${x * TILT_DEGREES.y}deg`)
    card.style.setProperty('--card-foil-x', `${x * FOIL_TRAVEL_PERCENT.x}%`)
    card.style.setProperty('--card-foil-y', `${y * FOIL_TRAVEL_PERCENT.y}%`)
  }
  stage.addEventListener('pointerdown', tilt)
  stage.addEventListener('pointermove', tilt)
  for (const event of ['pointerleave', 'pointerup', 'pointercancel']) {
    stage.addEventListener(event, () => { delete card.dataset.inspecting })
  }
}
