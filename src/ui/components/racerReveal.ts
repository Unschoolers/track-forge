import { GAME_NAME } from '@/domain/gameBrand'
import '@/styles/winter-flurry.css'
import { FORGE_PASS, forgeCardSlot } from '@/domain/progression/forgePass'
import { winterCard, WINTER_DRIVER_LABEL } from '@/domain/progression/winterCards'
import { winterCardArtwork } from '@/presentation/winterArtwork'
import { showReleasedCupScene } from './cardScene'
import { applySeasonCardScene } from './seasonCardScene'
import { seasonCardBack, seasonCardMilestone, seasonCardTitle, type SeasonCardPlacement } from './seasonCardBack'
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
import { rewardDismiss } from './rewardDismiss'
import { createCardCelebration } from './cardCelebration'
import { createRacerPortrait } from './racerPortrait'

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

function createCardBack(seasonTitle: string | undefined) {
  const back = element('div', 'racer-reveal-back')
  back.classList.add('reward-card-back')
  const title = element('span', 'reward-card-back-title', GAME_NAME)
  const seal = element('span', 'reward-card-seal')
  const logo = element('img', 'reward-card-logo')
  logo.src = `${import.meta.env.BASE_URL}icons/icon-512.png`
  logo.alt = ''
  logo.draggable = false
  seal.append(logo)
  back.append(title, seal)
  if (seasonTitle) back.append(element('span', 'reward-card-back-edition', seasonTitle))
  return back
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
  celebration?: boolean
  seasonCard?: SeasonCardPlacement
}

function setRewardArt(art: HTMLImageElement, reward: RewardReveal, winter: ReturnType<typeof winterCard>, artworkOverride?: string) {
  const { car, rarity } = reward
  const fallback = winter ? winterCardArtwork(winter.car, winter.rarity) : racerArtwork(car, rarity)
  const custom = reward.kind === 'card' && reward.award.racerReward
  const src = custom ? racerRewardArtwork(custom, rarity) : fallback
  setRacerImage(art, reward.preview && artworkOverride ? artworkOverride : src, fallback)
}

function createRevealStage(reward: RewardReveal, collected: boolean, celebrating: boolean, options: RevealDisplay) {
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
  if (reward.kind === 'card') badge.textContent = (reward.preview ? 'Example #' : 'World #') + reward.award.rank
  else badge.textContent = seasonTitle ?? 'Avatar'
  if (winter && placement && reward.revealed && !celebrating) attachCardFlip(stage, seasonCardBack(winter, placement), 'Show season details', !reward.preview)
  return { stage, card, front, back, winter, placement, seasonTitle }
}

function pairedPortrait(reward: RewardReveal, winter: ReturnType<typeof winterCard>) {
  const custom = reward.kind === 'card' ? reward.award.racerReward : undefined
  const name = winter ? WINTER_DRIVER_LABEL[winter.car] : custom?.label ?? CAR_SPECS[reward.car].name
  const title = custom ? custom.label : reward.kind === 'avatar' && !winter ? reward.label : `${name} Racer`
  const portrait = createRacerPortrait(name, {
    car: reward.car, rarity: reward.rarity,
    ...(winter ? { edition: FORGE_PASS.id } : {}),
    ...(custom ? { racerReward: custom } : {}),
  }, winter ? winterCardArtwork(winter.car, winter.rarity) : undefined)
  portrait.classList.add('reward-paired-portrait')
  if (winter) portrait.classList.add('reward-paired-winter')
  portrait.hidden = true
  return { portrait, title }
}

function celebrationHeading(reward: RewardReveal, placement: SeasonCardPlacement | undefined) {
  const heading = element('div', 'reward-celebration-heading')
  const label = placement ? seasonCardMilestone(placement.day) : reward.kind === 'card' ? `World #${reward.award.rank}` : 'Avatar reward'
  const kicker = element('span', 'reward-celebration-kicker', label)
  const rarity = element('strong', 'reward-celebration-rarity', reward.rarity)
  rarity.hidden = true
  heading.append(kicker, rarity)
  return { heading, rarity }
}

function revealSurface(reward: RewardReveal, fullscreen: boolean, seasonTitle: string | undefined) {
  const root = createUiSurface('section', 'racer-reveal', 'artwork')
  root.dataset.rewardKind = reward.kind
  if (fullscreen) {
    root.dataset.fullscreen = 'true'
    root.dataset.rarity = reward.rarity
  }
  if (seasonTitle) root.dataset.edition = 'winter'
  const rewardLabel = reward.kind === 'card' ? 'Weekly Cup card' : 'Avatar reward'
  root.setAttribute('aria-label', seasonTitle ? `${seasonTitle} card` : rewardLabel)
  return root
}

type RevealParts = ReturnType<typeof createRevealStage>
type PortraitPair = ReturnType<typeof pairedPortrait>
type CelebrationHeading = ReturnType<typeof celebrationHeading>

interface RevealInteractionOptions {
  reward: RewardReveal
  close: () => void
  equip: (() => void) | undefined
  options: RevealDisplay
  root: HTMLElement
  parts: RevealParts
  pair: PortraitPair | undefined
  heading: CelebrationHeading | undefined
  celebrating: boolean
}

function createRevealInteraction({ reward, close, equip, options, root, parts, pair, heading, celebrating }: RevealInteractionOptions) {
  const { stage, card, front, back, winter, seasonTitle } = parts
  const { fullscreen, neutral, continueLabel } = options
  const collected = neutral && reward.revealed
  let sequence: ReturnType<typeof createCardCelebration> | undefined
  let started = false
  const status = element('p', 'modal-subtitle')
  status.setAttribute('aria-live', 'polite')
  if (heading) status.hidden = true

  function reveal(skip = false): void {
    card.dataset.instant = String(skip)
    card.dataset.revealed = 'true'
    if (heading) heading.rarity.hidden = false
    flip.hidden = Boolean(heading && !skip)
    front.setAttribute('aria-hidden', 'false')
    back.setAttribute('aria-hidden', 'true')
    const seasonLabel = winter ? `${seasonTitle} · ${WINTER_DRIVER_LABEL[winter.car]}` : undefined
    renderRewardStatus(status, reward, fullscreen, neutral, seasonLabel)
    if (!options.celebration) flip.textContent = fullscreen && reward.revealed ? 'Back to collection' : continueLabel ?? 'Continue'
    skipButton.hidden = !flip.hidden
    equipButton.hidden = !equip
    if (skip) flip.focus()
    if (!skip && !celebrating && !reward.preview && root.isConnected) {
      emitMenuSound(root, reward.rarity === 'Legendary' ? 'legendary-foil' : 'card-turn')
    }
  }

  function showPair() {
    if (!pair) return
    skipButton.hidden = true
    pair.portrait.hidden = false
    status.hidden = false
    flip.hidden = false
    const detail = reward.kind === 'avatar' && !winterCard(reward.outfitId) ? 'Avatar unlocked' : 'Card + avatar unlocked'
    status.replaceChildren(element('strong', 'racer-reveal-title', pair.title),
      element('span', 'racer-reveal-detail', detail))
  }

  function begin() {
    if (started) return
    started = true
    if (!celebrating) { reveal(); return }
    if (heading) {
      flip.hidden = true
      flip.textContent = 'Tap anywhere to continue'
      skipButton.hidden = false
    }
    sequence = createCardCelebration(root, stage, reward.rarity)
    sequence.start(() => reveal(), showPair)
  }

  function skip() {
    sequence?.cancel()
    started = true
    reveal(true)
    if (celebrating) showPair()
  }

  function dismiss() {
    sequence?.cancel()
    if (root.isConnected && !reward.preview) emitMenuSound(flip, 'back')
    close()
  }

  const onFlip = () => {
    if (card.dataset.revealed === 'true') dismiss()
    else begin()
  }
  const flip = options.celebration ? rewardDismiss('racer-reveal-flip', onFlip)
    : createMenuAction('Tap to reveal', 'racer-reveal-flip', onFlip, collected ? 'secondary' : 'primary')
  if (heading) flip.textContent = 'Tap to reveal'
  const skipButton = createMenuAction('Skip', 'racer-reveal-skip', skip)
  const equipButton = createMenuAction('Equip', 'racer-reveal-equip', () => equip?.())
  for (const button of [flip, skipButton, equipButton]) skipMenuClick(button)
  skipButton.hidden = Boolean(heading)
  equipButton.hidden = true
  return { status, flip, skipButton, equipButton, reveal, begin, dismiss }
}

function attachCelebrationTap(root: HTMLElement, card: HTMLElement, pair: PortraitPair, controls: ReturnType<typeof createRevealInteraction>) {
  root.addEventListener('click', event => {
    if (event.target instanceof Element && event.target.closest('button')) return
    if (card.dataset.revealed !== 'true') controls.begin()
    else if (!pair.portrait.hidden) controls.dismiss()
  })
}

function prepareReveal(reward: RewardReveal, options: RevealDisplay) {
  const celebrating = !reward.preview && (options.celebration === true || !reward.revealed)
  const collected = options.neutral && reward.revealed
  const parts = createRevealStage(reward, collected && !celebrating, celebrating, options)
  const root = revealSurface(reward, options.fullscreen || options.celebration === true, parts.seasonTitle)
  if (parts.placement && parts.placement.season.id !== FORGE_PASS.id) root.dataset.passCard = 'true'
  const pair = celebrating ? pairedPortrait(reward, parts.winter) : undefined
  const heading = options.celebration && celebrating ? celebrationHeading(reward, parts.placement) : undefined
  if (heading) {
    root.dataset.celebrationLayout = 'true'
    root.dataset.rarity = reward.rarity
  }
  if (pair) parts.stage.append(pair.portrait)
  return { celebrating, collected, parts, root, pair, heading }
}

function mountReveal(
  prepared: ReturnType<typeof prepareReveal>, controls: ReturnType<typeof createRevealInteraction>, options: RevealDisplay,
) {
  const { root, parts: { stage, front }, collected, celebrating, heading } = prepared
  const { status, flip, skipButton, equipButton } = controls
  const actions = element('div', 'racer-reveal-actions')
  if (collected && options.fullscreen && !prepared.parts.winter && !celebrating) {
    front.querySelector('.collection-card-scene')?.append(status)
    actions.append(equipButton)
    root.append(stage, actions)
    return
  }
  actions.append(flip, skipButton, equipButton)
  if (heading) root.append(heading.heading)
  root.append(stage, status, actions)
}

function initializeReveal(
  prepared: ReturnType<typeof prepareReveal>, controls: ReturnType<typeof createRevealInteraction>,
  reward: RewardReveal, options: RevealDisplay, autoReveal: boolean,
) {
  const { root, parts: { card, front, back }, celebrating, pair } = prepared
  card.dataset.instant = 'true'
  card.dataset.revealed = 'false'
  front.setAttribute('aria-hidden', 'true')
  back.setAttribute('aria-hidden', 'false')
  controls.status.textContent = reward.preview ? 'Simulated reward reveal' : reward.kind === 'card' ? 'Weekly Cup complete' : 'Avatar reward'
  if (reward.revealed && !celebrating) controls.reveal(true)
  else if (autoReveal) requestAnimationFrame(() => requestAnimationFrame(() => {
    if (root.isConnected && card.dataset.revealed !== 'true') controls.begin()
  }))
  if (options.celebration && pair) attachCelebrationTap(root, card, pair, controls)
}

/** One animation, rarity styling, inspection and accessibility contract for cards and avatars. */
export function createRewardReveal(reward: RewardReveal, close: () => void, equip?: () => void, autoReveal = false, display: boolean | RevealDisplay = false): HTMLElement {
  const options: RevealDisplay = typeof display === 'boolean' ? { fullscreen: display, neutral: false } : display
  const prepared = prepareReveal(reward, options)
  const { root, parts, pair, heading, celebrating } = prepared
  const controls = createRevealInteraction({ reward, close, equip, options, root, parts, pair, heading, celebrating })
  mountReveal(prepared, controls, options)
  initializeReveal(prepared, controls, reward, options, autoReveal)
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
