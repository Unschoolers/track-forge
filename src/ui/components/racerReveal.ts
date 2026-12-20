import '@/styles/winter-flurry.css'
import { FORGE_PASS } from '@/domain/progression/forgePass'
import { winterCard } from '@/domain/progression/winterCards'
import { winterCardArtwork } from '@/presentation/winterArtwork'
import { showReleasedCupScene } from './cardScene'
import { applySeasonCardScene } from './seasonCardScene'
import { seasonCardBack } from './seasonCardBack'
import { attachCardFlip } from './cardFlip'
import type { CarId } from '@/domain/carId'
import type { RacerCardAward } from '@/domain/progression/racerCards'
import { cardRewardReveal, type RewardReveal } from '@/domain/progression/rewardReveal'
import { weeklyCup } from '@/domain/race/cupLeaderboard'
import { CAR_SPECS } from '@/domain/config'
import { racerArtwork, racerRewardArtwork, setRacerImage } from '@/presentation/racerArtwork'
import { element, createUiSurface } from '@/ui/dom'
import { applyRacerTint } from './racerTint'
import { createMenuAction } from '@/ui/menu/menuControls'
import { emitMenuSound, skipMenuClick } from '@/ui/menuSound'

export function racerCardWeek(week: number): string {
  const format = (time: number) => new Date(time).toISOString().slice(0, 10)
  const cup = weeklyCup(week)
  return `${format(cup.startsAt)} – ${format(cup.endsAt - 1)}`
}

export function createRacerReveal(car: CarId, close: () => void, award: RacerCardAward,
  { equip, autoReveal = false, preview = false, fullscreen = false, neutral = false }: {
    equip?: (() => void) | undefined
    autoReveal?: boolean | undefined
    preview?: boolean | undefined
    fullscreen?: boolean | undefined
    neutral?: boolean | undefined
  } = {}): HTMLElement {
  if (car !== award.car) throw new Error('Reward reveal car does not match award')
  return createRewardReveal(cardRewardReveal(award, preview), close, equip, autoReveal, { fullscreen, neutral })
}

function createCardFront(rarity: string, collected: boolean, winter: boolean) {
  const front = element('div', 'racer-reveal-front')
  const foil = element('span', 'racer-reveal-foil')
  foil.setAttribute('aria-hidden', 'true')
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

export function cupStamp(week: number): string {
  const cup = weeklyCup(week)
  const format = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  return format.formatRange(new Date(cup.startsAt), new Date(cup.endsAt - 1))
}

function renderRewardStatus(status: HTMLElement, reward: RewardReveal, fullscreen: boolean, neutral: boolean, seasonLabel?: string): void {
  if (seasonLabel) {
    status.textContent = `${seasonLabel} · ${reward.preview ? 'Preview only' : 'Collected'}`
    return
  }
  const label = reward.kind === 'card' ? 'Racer' : reward.label
  const title = neutral ? label : `${CAR_SPECS[reward.car].name} ${label}`
  const detail = reward.kind === 'card' ? `World #${reward.award.rank} · ${racerCardWeek(reward.award.week)}` : 'Cosmetic only'
  if (fullscreen && reward.kind === 'card') {
    const collected = neutral && reward.revealed
    status.replaceChildren(element('strong', 'racer-reveal-title', collected ? 'Weekly Cup' : title),
      element('span', 'racer-reveal-detail', collected ? cupStamp(reward.award.week) : detail))
    return
  }
  status.textContent = `${title} · ${reward.rarity} · ${reward.preview ? 'Preview only' : detail}`
}

interface RevealDisplay {
  fullscreen: boolean
  neutral: boolean
  artworkOverride?: string
  continueLabel?: string
}

function setRewardArt(art: HTMLImageElement, reward: RewardReveal, winter: ReturnType<typeof winterCard>, artworkOverride?: string) {
  const { car, rarity } = reward
  const fallback = winter ? winterCardArtwork(winter.car, winter.rarity) : racerArtwork(car, rarity)
  const custom = reward.kind === 'card' && reward.award.racerReward
  const src = custom ? racerRewardArtwork(custom, rarity) : fallback
  setRacerImage(art, reward.preview && artworkOverride ? artworkOverride : src, fallback)
}

function createRevealStage(reward: RewardReveal, collected: boolean, artworkOverride?: string) {
  const { rarity } = reward
  const winter = reward.kind === 'avatar' ? winterCard(reward.outfitId) : undefined
  const stage = element('div', 'racer-reveal-stage')
  const card = createUiSurface('div', 'racer-reveal-card', 'artwork')
  const back = element('div', 'racer-reveal-back', 'TRACK FORGE')
  const { front, art, caption, badge } = createCardFront(rarity, collected, Boolean(winter))
  if (winter) applySeasonCardScene(front, art, winter.outfitId)
  if (winter && rarity === 'Legendary') front.append(element('span', 'winter-flurry'))
  card.append(front, back)
  stage.append(card)
  attachRevealTilt(stage, card)
  card.dataset.rarity = rarity
  setRewardArt(art, reward, winter, artworkOverride)
  if (collected && !winter) applyRacerTint(art, card)
  caption.textContent = rarity
  if (reward.kind === 'card') badge.textContent = (reward.preview ? 'Example #' : 'World #') + reward.award.rank
  else badge.textContent = winter ? FORGE_PASS.title : 'Avatar'
  if (winter && reward.revealed) attachCardFlip(stage, seasonCardBack(winter), 'Show season details', !reward.preview)
  return { stage, card, front, back, winter }
}

function revealSurface(reward: RewardReveal, fullscreen: boolean, winter: boolean) {
  const root = createUiSurface('section', 'racer-reveal', 'artwork')
  root.dataset.rewardKind = reward.kind
  if (fullscreen) {
    root.dataset.fullscreen = 'true'
    root.dataset.rarity = reward.rarity
  }
  if (winter) root.dataset.edition = 'winter'
  const rewardLabel = reward.kind === 'card' ? 'Weekly Cup card' : 'Avatar reward'
  root.setAttribute('aria-label', winter ? `${FORGE_PASS.title} card` : rewardLabel)
  return root
}

/** One animation, rarity styling, inspection and accessibility contract for cards and avatars. */
export function createRewardReveal(reward: RewardReveal, close: () => void, equip?: () => void, autoReveal = false, display: boolean | RevealDisplay = false): HTMLElement {
  const options: RevealDisplay = typeof display === 'boolean' ? { fullscreen: display, neutral: false } : display
  const { fullscreen, neutral, artworkOverride, continueLabel } = options
  const collected = neutral && reward.revealed
  const { stage, card, front, back, winter } = createRevealStage(reward, collected, artworkOverride)
  const root = revealSurface(reward, fullscreen, Boolean(winter))
  const status = element('p', 'modal-subtitle')
  status.setAttribute('aria-live', 'polite')

  function reveal(skip = false): void {
    card.dataset.instant = String(skip)
    card.dataset.revealed = 'true'
    front.setAttribute('aria-hidden', 'false')
    back.setAttribute('aria-hidden', 'true')
    renderRewardStatus(status, reward, fullscreen, neutral, winter?.label)
    flip.textContent = fullscreen && reward.revealed ? 'Back to collection' : continueLabel ?? 'Continue'
    skipButton.hidden = true
    equipButton.hidden = !equip
    if (skip) flip.focus()
    if (!skip && !reward.preview && root.isConnected) {
      emitMenuSound(root, reward.rarity === 'Legendary' ? 'legendary-foil' : 'card-turn')
    }
  }

  const flip = createMenuAction('Tap to reveal', 'racer-reveal-flip', () => {
    if (card.dataset.revealed === 'true') {
      if (root.isConnected && !reward.preview) emitMenuSound(flip, 'back')
      close()
    }
    else reveal()
  }, collected ? 'secondary' : 'primary')
  const skipButton = createMenuAction('Skip', 'racer-reveal-skip', () => reveal(true))
  skipMenuClick(flip)
  skipMenuClick(skipButton)
  const equipButton = createMenuAction('Equip', 'racer-reveal-equip', () => equip?.())
  skipMenuClick(equipButton)
  const actions = element('div', 'racer-reveal-actions')
  if (collected && fullscreen && !winter) {
    front.querySelector('.collection-card-scene')?.append(status)
    actions.append(equipButton)
    root.append(stage, actions)
  } else {
    actions.append(flip, skipButton, equipButton)
    root.append(stage, status, actions)
  }
  card.dataset.instant = 'true'
  card.dataset.revealed = 'false'
  front.setAttribute('aria-hidden', 'true')
  back.setAttribute('aria-hidden', 'false')
  status.textContent = reward.preview ? 'Simulated reward reveal' : reward.kind === 'card' ? 'Weekly Cup complete' : 'Avatar reward'
  equipButton.hidden = true
  if (reward.revealed) reveal(true)
  else if (autoReveal) requestAnimationFrame(() => requestAnimationFrame(() => {
    if (root.isConnected && card.dataset.revealed !== 'true') reveal()
  }))
  if (reward.kind === 'card' && !reward.preview) showReleasedCupScene(root, reward.award.racerReward, reward.rarity)
  return root
}

function attachRevealTilt(stage: HTMLElement, card: HTMLElement): void {
  function tilt(event: PointerEvent): void {
    if (stage.hasAttribute('data-editing') || card.hasAttribute('data-stats') || (event.target instanceof Element && event.target.closest('button'))) return
    if (card.dataset.revealed !== 'true' || (event.pointerType !== 'mouse' && !event.buttons)) return
    const bounds = stage.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    const x = Math.max(-.5, Math.min(.5, (event.clientX - bounds.left) / bounds.width - .5))
    const y = Math.max(-.5, Math.min(.5, (event.clientY - bounds.top) / bounds.height - .5))
    card.dataset.inspecting = 'true'
    card.style.setProperty('--card-tilt-x', `${-y * 16}deg`)
    card.style.setProperty('--card-tilt-y', `${x * 20}deg`)
    card.style.setProperty('--card-foil-x', `${x * 44}%`)
  }
  stage.addEventListener('pointerdown', tilt)
  stage.addEventListener('pointermove', tilt)
  for (const event of ['pointerleave', 'pointerup', 'pointercancel']) {
    stage.addEventListener(event, () => { delete card.dataset.inspecting })
  }
}
