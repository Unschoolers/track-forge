import '@/styles/winter-flurry.css'
import { winterOutfitArtwork } from '@/presentation/winterArtwork'
import type { CarId } from '@/domain/carId'
import type { RacerCardAward } from '@/domain/progression/racerCards'
import { cardRewardReveal, type RewardReveal } from '@/domain/progression/rewardReveal'
import { weeklyCup } from '@/domain/race/cupLeaderboard'
import { CAR_SPECS } from '@/domain/config'
import { racerArtwork, racerRewardArtwork, setRacerImage } from '@/presentation/racerArtwork'
import { element, createUiSurface } from '@/ui/dom'
import { applyRacerTint } from './racerTint'
import { createMenuAction } from '@/ui/menu/menuControls'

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

function createCardFront(rarity: string, collected: boolean) {
  const front = element('div', 'racer-reveal-front')
  const foil = element('span', 'racer-reveal-foil')
  foil.setAttribute('aria-hidden', 'true')
  const art = element('img')
  art.draggable = false
  art.alt = ''
  const caption = element('strong', 'racer-reveal-caption')
  const badge = element('span', 'racer-card-rank')
  if (collected) {
    const scene = createUiSurface('div', 'collection-card-scene', 'artwork')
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

function renderRewardStatus(status: HTMLElement, reward: RewardReveal, fullscreen: boolean, neutral: boolean): void {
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

/** One animation, rarity styling, inspection and accessibility contract for cards and avatars. */
export function createRewardReveal(reward: RewardReveal, close: () => void, equip?: () => void, autoReveal = false, display: boolean | { fullscreen: boolean; neutral: boolean; artworkOverride?: string; continueLabel?: string } = false): HTMLElement {
  const fullscreen = typeof display === 'boolean' ? display : display.fullscreen
  const neutral = typeof display === 'boolean' ? false : display.neutral
  const root = createUiSurface('section', 'racer-reveal', 'artwork')
  const { car, rarity, preview } = reward
  root.dataset.rewardKind = reward.kind
  if (fullscreen) {
    root.dataset.fullscreen = 'true'
    root.dataset.rarity = rarity
  }
  const winter = reward.kind === 'avatar' && winterOutfitArtwork(reward.outfitId)
  if (winter) root.dataset.edition = 'winter'
  root.setAttribute('aria-label', winter ? 'Winter Legends card' : reward.kind === 'card' ? 'Weekly Cup card' : 'Avatar reward')
  const stage = element('div', 'racer-reveal-stage')
  const card = createUiSurface('div', 'racer-reveal-card', 'artwork')
  const back = element('div', 'racer-reveal-back', 'TRACK FORGE')
  const collected = neutral && reward.revealed
  const { front, art, caption, badge } = createCardFront(rarity, collected)
  if (winter && rarity === 'Legendary') front.append(element('span', 'winter-flurry'))
  card.append(back, front)
  stage.append(card)
  attachRevealTilt(stage, card)
  const status = element('p', 'modal-subtitle')
  status.setAttribute('aria-live', 'polite')

  function renderArt(): void {
    card.dataset.rarity = rarity
    const fallback = winter || racerArtwork(car, rarity)
    const src = preview && typeof display !== 'boolean' && display.artworkOverride ? display.artworkOverride : reward.kind === 'card' && reward.award.racerReward ? racerRewardArtwork(reward.award.racerReward, rarity) : fallback
    setRacerImage(art, src, fallback)
    if (collected) applyRacerTint(art, card)
    caption.textContent = rarity
    badge.textContent = reward.kind === 'card' ? (preview ? 'Example #' : 'World #') + reward.award.rank : winter ? 'Winter ’26' : 'Avatar'
  }

  function reveal(skip = false): void {
    card.dataset.instant = String(skip)
    card.dataset.revealed = 'true'
    front.setAttribute('aria-hidden', 'false')
    back.setAttribute('aria-hidden', 'true')
    renderRewardStatus(status, reward, fullscreen, neutral || Boolean(winter))
    flip.textContent = fullscreen && reward.revealed ? 'Back to collection' : (typeof display === 'boolean' ? undefined : display.continueLabel) ?? 'Continue'
    skipButton.hidden = true
    equipButton.hidden = !equip
    if (skip) flip.focus()
  }

  function reset(): void {
    card.dataset.instant = 'true'
    card.dataset.revealed = 'false'
    delete card.dataset.inspecting
    front.setAttribute('aria-hidden', 'true')
    back.setAttribute('aria-hidden', 'false')
    renderArt()
    status.textContent = preview ? 'Simulated reward reveal' : reward.kind === 'card' ? 'Weekly Cup complete' : 'Avatar reward'
    flip.textContent = 'Tap to reveal'
    skipButton.hidden = false
    equipButton.hidden = true
  }

  const flip = createMenuAction('Tap to reveal', 'racer-reveal-flip', () => {
    if (card.dataset.revealed === 'true') close()
    else reveal()
  }, collected ? 'secondary' : 'primary')
  const skipButton = createMenuAction('Skip', 'racer-reveal-skip', () => reveal(true))
  const equipButton = createMenuAction('Equip', 'racer-reveal-equip', () => equip?.())
  const actions = element('div', 'racer-reveal-actions')
  if (collected && fullscreen) {
    front.querySelector('.collection-card-scene')?.append(status)
    actions.append(equipButton)
    root.append(stage, actions)
  } else {
    actions.append(flip, skipButton, equipButton)
    root.append(stage, status, actions)
  }
  reset()
  if (reward.revealed) reveal(true)
  else if (autoReveal) requestAnimationFrame(() => requestAnimationFrame(() => {
    if (root.isConnected && card.dataset.revealed !== 'true') reveal()
  }))
  return root
}

function attachRevealTilt(stage: HTMLElement, card: HTMLElement): void {
  function tilt(event: PointerEvent): void {
    if (card.hasAttribute('data-stats') || (event.target instanceof Element && event.target.closest('button'))) return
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
