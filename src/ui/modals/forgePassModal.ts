import type { BackgroundReward } from '@/domain/progression/backgroundCollectible'
import { seasonBackgroundUrl } from '@/presentation/seasonBackground'
import '@/styles/forge-background.css'
import { winterSeason, type SeasonDefinition } from '@/domain/progression/seasonDefinition'
import { createSeasonPoster, seasonPromotion, type ReadPoster } from './promotion'
import { PASS_NAME } from '@/domain/gameBrand'
import type { CarId } from '@/domain/carId'
import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'
import { FORGE_DAILY_QUESTS, FORGE_LANES, FORGE_SPIN_BATCH_SIZE, forgeLevel, forgeReward, forgeSpinSourceId, type ForgeProgress, type ForgeReward, type ForgeSpin, isForgeActive } from '@/domain/progression/forgePass'
import { completedQuests, periodIds, QUEST_KINDS, type QuestProgress } from '@/domain/progression/quests'
import { reactionLabel } from '@/domain/progression/reactionLoadout'
import { SLEIGH_SKIN_ID, VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { winterCardReveal } from '@/domain/progression/winterCards'
import { vehicleSkinUrl } from '@/presentation/vehicleBitmapArt'
import { seasonThumbnail, showPublishedFraming, type ReadFraming } from '@/ui/components/seasonCardScene'
import { createBillingOffers, type BillingPanel } from '@/ui/components/billingOffers'
import { createPaintRewardReveal } from '@/ui/components/paintRewardReveal'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { createRaceReaction } from '@/ui/components/raceReaction'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { createRewardProgress } from '@/ui/components/rewardRow'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { showForgeWheel } from './forgePassWheel'
import { createForgeRehearsalControls, type ForgeRehearsalControls } from './forgeRehearsalControls'
import { createModalFrame, setModalTitle, type ModalFrame } from './modalFrame'
import '@/styles/forge-pass.css'

export interface SeasonPassOption {
  readonly season: SeasonDefinition
  readonly progress: ForgeProgress | undefined
}

export interface ForgePassProps {
  readonly billing?: BillingPanel | undefined
  readonly season?: SeasonDefinition | undefined
  readonly seasons?: readonly SeasonPassOption[] | undefined
  readonly readPoster?: ReadPoster | undefined
  readonly readCardFraming?: ReadFraming | undefined
  readonly progress: ForgeProgress | undefined
  readonly now: number
  readonly daily: QuestProgress
  readonly featured: CarId | null
  readonly initialView?: 'pass' | 'wheel'
  readonly spin: (spin: ForgeSpin) => Promise<PaintColor>
  readonly spinTen?: ((spins: readonly ForgeSpin[]) => Promise<readonly PaintColor[]>) | undefined
  readonly rehearsal?: ForgeRehearsalControls | undefined
  readonly advanced?: boolean
  readonly feedback?: (emphasis: 'normal' | 'confirm') => void
  readonly close: () => void
  readonly quests: () => void
}

type PassCard = Extract<ForgeReward, { kind: 'card' }>
const vehicle = VEHICLE_SKINS[SLEIGH_SKIN_ID]

function artwork(src: string) {
  const image = element('img')
  image.src = src
  image.alt = ''
  image.decoding = 'async'
  return image
}

function overview(props: ForgePassProps, progress: ForgeProgress | undefined, season: SeasonDefinition) {
  const hero = createUiSurface('section', 'forge-hero', 'artwork')
  const title = element('div', 'forge-headline')
  const winter = season.id === winterSeason.id
  const banner = element('div', 'forge-banner')
  title.append(element('span', '', winter ? `Level ${season.levels} · Legendary` : 'Season pass'),
    element('strong', '', winter ? vehicle.label : season.title))
  banner.append(createSeasonPoster(seasonPromotion(season, props.readPoster)), title)
  const level = forgeLevel(progress)
  const meter = createRewardProgress(`${winter ? PASS_NAME : season.title} levels`, level, season.levels)
  const status = element('p')
  const today = periodIds(props.now).daily
  if (level >= season.levels) status.textContent = winter && props.advanced !== false
    ? 'Pass complete. Equip your sleigh in the Green garage.' : 'Pass complete.'
  else if (props.now >= season.endsAt) status.textContent = 'Season ended. Your earned spins are still available.'
  else if (progress?.days.includes(today)) status.textContent = 'Today’s level is earned. Finish a Weekly Cup for a catch-up level.'
  else status.textContent = `Complete any ${FORGE_DAILY_QUESTS} of ${QUEST_KINDS.length} daily quests for a level. Finish a Weekly Cup for a catch-up level.`
  const summary = element('div', 'forge-summary')
  summary.append(meter, status)
  hero.append(banner, summary)
  return hero
}

interface RoadActions {
  readonly preview: (card: PassCard, earned: boolean, slot: ForgeSpin) => void
  readonly previewBackground: (reward: BackgroundReward, earned: boolean) => void
  readonly wheel: () => void
  readonly advanced: boolean
  readonly season: SeasonDefinition
  readonly available: ForgeSpin[]
  readonly receipts: ReadonlyMap<string, PaintColor>
  readonly ready: boolean
}

const rewardLabels = { earned: 'Earned', won: 'Won', locked: 'Locked', offline: 'Unspent', preview: 'Preview' } as const

/** A level is shared by both lanes, but each prize has its own receipt or unlock. */
function rewardDetail(cell: HTMLElement, state: keyof typeof rewardLabels, title: string, subtitle?: string) {
  cell.dataset.rewardState = state
  const detail = element('span', 'forge-prize')
  const status = element('span', 'forge-prize-status')
  status.append(element('span', state === 'won' ? 'visually-hidden' : '', rewardLabels[state]))
  if (state !== 'offline') status.prepend(createRaceIcon(state === 'locked' || state === 'preview' ? 'lock' : 'check', 'forge-status-icon'))
  detail.append(element('strong', '', title))
  if (subtitle) detail.append(element('small', '', subtitle))
  detail.append(status)
  cell.append(detail)
  return cell
}

function spinCell(spin: ForgeSpin, earned: boolean, actions: RoadActions) {
  const color = actions.receipts.get(forgeSpinSourceId(spin))
  const cell = element('span', 'forge-cell')
  if (earned && color) {
    cell.append(createSprayCanIcon(color))
    return rewardDetail(cell, 'won', `+1 ${PAINT_COLORS[color].label}`)
  }
  if (earned) actions.available.push(spin)
  cell.append(element('span', 'forge-wheel-icon'))
  if (!earned || !actions.ready) return rewardDetail(cell, earned ? 'offline' : 'locked', '1 spin')
  cell.dataset.rewardState = 'ready'
  cell.append(element('strong', '', '1 spin'))
  return cell
}

function collectibleCard(slot: ForgeSpin, reward: PassCard, earned: boolean, actions: RoadActions) {
  const suffix = slot.day > 0 && slot.lane === 'founder' && actions.season.id !== winterSeason.id ? '-founder' : ''
  const card = createMenuAction('', `forge-card-${slot.day}${suffix}`, () => actions.preview(reward, earned, slot))
  card.classList.add('forge-cell', 'forge-card-preview')
  card.append(seasonThumbnail(reward))
  card.setAttribute('aria-label', `View ${reward.car} ${reward.rarity} card and avatar · ${earned ? 'Earned' : 'Locked · Preview'}`)
  return card
}

function rewardCell(slot: ForgeSpin, reached: boolean, actions: RoadActions) {
  const gated = reached && slot.day > 0 && slot.lane === 'founder' && !actions.advanced
  const earned = reached && !gated
  const reward = forgeReward(slot.day, slot.lane, actions.season)
  if (!reward && slot.day > 0) return element('span', 'forge-start', 'Unassigned')
  if (!reward) return element('span', 'forge-start', earned ? 'Unlocked' : 'First activity')
  if (reward.kind === 'spin') return spinCell(slot, earned, actions)
  const state = earned ? 'earned' : 'locked'
  if (reward.kind === 'card') {
    const card = collectibleCard(slot, reward, earned, actions)
    return rewardDetail(card, gated ? 'preview' : state, reward.rarity, 'Card + avatar')
  }
  if (reward.kind === 'background') {
    const cell = createMenuAction('', `forge-background-${slot.day}-${slot.lane}`, () => actions.previewBackground(reward, earned))
    cell.classList.add('forge-cell', 'forge-background-preview')
    cell.append(artwork(seasonBackgroundUrl(reward.artwork)))
    cell.setAttribute('aria-label', `View ${reward.title} background · ${earned ? 'Earned' : 'Locked · Preview'}`)
    return rewardDetail(cell, gated ? 'preview' : state, reward.title, 'Home background')
  }
  const prize = element('span', 'forge-cell')
  if (reward.kind === 'reaction') {
    prize.append(createRaceReaction(reward.id, true))
    return rewardDetail(prize, state, reactionLabel(reward.id))
  }
  prize.append(artwork(vehicleSkinUrl(vehicle.car, SLEIGH_SKIN_ID)))
  return rewardDetail(prize, state, vehicle.label)
}

function showBackgroundReward(
  frame: ModalFrame, navigation: ReturnType<typeof passNavigation>, reward: BackgroundReward, earned: boolean, back: () => void,
) {
  frame.header.querySelector('[data-action="forge-level"]')?.remove()
  navigation.detail(reward.title, earned ? 'Home background · Earned' : 'Home background · Preview')
  const surface = createUiSurface('section', 'forge-background-detail', 'artwork')
  const image = artwork(seasonBackgroundUrl(reward.artwork))
  image.alt = `${reward.title} background`
  surface.append(image, createMenuAction('Back to pass', 'forge-background-back', back))
  frame.body.replaceChildren(surface)
  surface.querySelector('button')?.focus({ preventScroll: true })
}

/** Group lenses mount only while on screen, even with an entire season of unspent spins. */
function rewardSurface(cell: HTMLElement) {
  if (!(cell instanceof HTMLButtonElement)) return cell
  const wrapper = createUiSurface('div', 'forge-control')
  wrapper.append(cell)
  return wrapper
}

function levelRow(day: number, count: number, earned: boolean) {
  const row = element('li', 'forge-row')
  row.dataset.state = earned ? 'earned' : day === count + 1 ? 'next' : 'locked'
  if (day === count) row.setAttribute('aria-current', 'step')
  const label = day ? `Level ${day}` : 'First activity'
  row.setAttribute('aria-label', `${label} · ${earned ? 'Earned' : 'Locked'}`)
  row.append(element('span', 'forge-level', String(day)))
  return row
}

function rewardRoad(progress: ForgeProgress | undefined, actions: RoadActions) {
  const road = createUiSurface('ol', 'forge-road', 'dense')
  road.setAttribute('aria-label', `Rewards by ${actions.season.title} level`)
  const count = forgeLevel(progress)
  for (let day = 0; day <= actions.season.levels; day++) {
    const earned = Boolean(progress) && day <= count
    const row = levelRow(day, count, earned)
    const lanes = actions.season.advanced ? FORGE_LANES : [day === 0 ? 'founder' : 'free'] as const
    for (const lane of lanes) row.append(rewardSurface(rewardCell({ day, lane, seasonId: actions.season.id }, earned, actions)))
    road.append(row)
  }
  return road
}

function keepFocusedRewardVisible(road: HTMLElement, body: HTMLElement, heading: HTMLElement) {
  road.addEventListener('focusin', ({ target }) => {
    if (!(target instanceof HTMLElement) || !target.matches(':focus-visible')) return
    const overlap = heading.getBoundingClientRect().bottom - target.getBoundingClientRect().top
    if (overlap > 0) body.scrollTop -= Math.ceil(overlap)
  })
}

function controls(frame: ModalFrame, props: ForgePassProps, actions: RoadActions) {
  const today = periodIds(props.now).daily
  const completed = props.daily.id === today ? completedQuests(props.daily, 'daily') : 0
  const count = actions.available.length
  if (isForgeActive(props.now, props.season) || props.rehearsal?.active) {
    const label = `Quests · ${Math.min(completed, FORGE_DAILY_QUESTS)}/${FORGE_DAILY_QUESTS}`
    frame.footer.append(createMenuAction(label, 'forge-quests', props.quests, count ? 'secondary' : 'primary'))
  }
  if (!count) return
  if (!actions.ready) {
    frame.footer.append(element('span', '', 'Refresh your account to spin.'))
    return
  }
  const wheel = createMenuAction('', 'forge-wheel', actions.wheel, 'primary')
  wheel.dataset.rewardState = 'ready'
  wheel.append(element('span', 'forge-wheel-icon'), element('strong', '', 'Paint wheel'), element('span', 'forge-count', spinCount(count)))
  frame.footer.append(wheel)
}

function spinCount(count: number) {
  return count === 1 ? '1 spin' : `${count} spins`
}

const HALF = .5

function centerLevel(body: HTMLElement) {
  const marker = body.querySelector<HTMLElement>('[aria-current=step]')
  if (!marker?.previousElementSibling) {
    body.scrollTop = 0
    return
  }
  const row = marker.getBoundingClientRect()
  const heading = body.querySelector('.forge-road-heading')?.clientHeight ?? 0
  body.scrollTop += row.top - body.getBoundingClientRect().top + (row.height - body.clientHeight - heading) * HALF
}

function levelControl(body: HTMLElement, level: number, levels: number) {
  const jump = createMenuAction('', 'forge-level', () => centerLevel(body))
  const numbers = element('span')
  numbers.append(element('strong', '', String(level)), ` / ${levels}`)
  jump.setAttribute('aria-label', `Jump to current level ${level} of ${levels}`)
  jump.append(element('small', '', 'LEVEL'), numbers)
  return jump
}

function roadLabels(advanced: boolean, season: SeasonDefinition, premium: boolean) {
  const labels = element('div', 'forge-row forge-labels')
  if (!season.advanced) {
    labels.append(element('span', '', 'Level'), element('span', '', 'Rewards'))
    return labels
  }
  const lane = element('span', '', premium ? 'Premium' : 'Advanced')
  if (!advanced) lane.prepend(createRaceIcon('lock', 'forge-status-icon'))
  labels.append(element('span', '', 'Level'), element('span', '', 'Free'), lane)
  return labels
}

function presentPaint(frame: ModalFrame, colors: readonly PaintColor[]) {
  const panes = [frame.header, frame.body, frame.footer]
  const close = () => {
    reveal.remove()
    for (const pane of panes) pane.inert = false
    const target = frame.footer.querySelector<HTMLButtonElement>('[data-action=forge-wheel]') ?? frame.header.querySelector('button')
    target?.focus({ preventScroll: true })
  }
  const paints = colors.map(color => ({ color, count: 1 }))
  const reveal = createPaintRewardReveal(paints, close, { source: 'Paint wheel', instant: colors.length > 1 })
  for (const pane of panes) pane.inert = true
  frame.footer.after(reveal)
  reveal.querySelector('button')?.focus({ preventScroll: true })
}

function seasonSelector(props: ForgePassProps, season: SeasonDefinition, overlay: HTMLElement) {
  if (!props.seasons || props.seasons.length < 2) return undefined
  const label = element('label', 'forge-season-select', 'Season')
  const select = element('select')
  for (const option of props.seasons) {
    const item = element('option', '', option.season.title)
    item.value = option.season.id
    select.append(item)
  }
  select.value = season.id
  select.addEventListener('change', () => {
    const selected = props.seasons?.find(option => option.season.id === select.value)
    if (!selected) return
    createForgePassModal({ ...props, season: selected.season, progress: selected.progress }, overlay)
    overlay.querySelector('select')?.focus({ preventScroll: true })
  })
  label.append(select)
  return label
}

/** Keep the mounted overlay so the menu material observer follows every selected pass. */
function passFrame(season: SeasonDefinition, back: () => void, existing?: HTMLElement): ModalFrame {
  const frame = createModalFrame(season.title, '', back, 'forge-pass')
  if (!existing) return frame
  existing.replaceChildren(...frame.overlay.childNodes)
  Object.assign(existing.dataset, frame.overlay.dataset)
  return { ...frame, overlay: existing }
}

function passNavigation(frame: ModalFrame, close: () => void, road: () => void) {
  let returnPoint: { scroll: number; action?: string | undefined } | undefined
  const subtitle = frame.header.querySelector('.modal-subtitle')
  function view(title: string, description: string) {
    setModalTitle(frame, title)
    if (subtitle) subtitle.textContent = description
    frame.footer.replaceChildren()
  }
  function detail(title: string, description: string) {
    const action = frame.overlay.querySelector<HTMLElement>(':focus')?.dataset.action
    returnPoint ??= { scroll: frame.body.scrollTop, action }
    view(title, description)
  }
  function restore() {
    if (!returnPoint) return
    frame.body.scrollTop = returnPoint.scroll
    const action = returnPoint.action && frame.overlay.querySelector<HTMLElement>(`[data-action="${returnPoint.action}"]`)
    const target = action || frame.header.querySelector('button')
    target?.focus({ preventScroll: true })
    returnPoint = undefined
  }
  function back() {
    if (frame.overlay.querySelector('[aria-busy=true]')) return
    if (returnPoint) road()
    else close()
  }
  return { view, detail, restore, back }
}

function passAccess(props: ForgePassProps) {
  const pinned = props.season ?? winterSeason
  const locked = !pinned.advanced && Boolean(props.billing) && isForgeActive(props.now, pinned)
  const season = locked ? { ...pinned, advanced: true } : pinned
  const advanced = !locked && season.advanced && (props.advanced ?? true)
  const offers = locked && props.billing ? createBillingOffers(props.billing, season.id) : undefined
  return { season, advanced, locked, offers }
}

export function createForgePassModal(props: ForgePassProps, existing?: HTMLElement): HTMLElement {
  const { season, advanced, locked, offers } = passAccess(props)
  const progress = props.progress?.seasonId === season.id ? props.progress : undefined
  let updatedProgress = progress
  const receipts = new Map(progress?.spins.map(spin => [forgeSpinSourceId(spin), spin.color]))
  const available: ForgeSpin[] = []
  const frame = passFrame(season, () => navigation.back(), existing)
  frame.overlay.dataset.theme = season.theme
  frame.overlay.dataset.singleLane = String(!season.advanced)
  frame.overlay.dataset.passTier = advanced ? 'advanced' : 'regular'
  const jump = levelControl(frame.body, forgeLevel(progress), season.levels)
  const navigation = passNavigation(frame, props.close, road)
  const dates = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  function preview(card: PassCard, earned: boolean, { day, lane }: ForgeSpin) {
    jump.remove()
    navigation.detail(card.rarity, `${season.title} · ${earned ? 'Earned' : 'Preview'}`)
    const reveal = createRewardReveal(winterCardReveal(card.car, card.rarity, !earned), road, undefined, !earned,
      { fullscreen: false, neutral: false, continueLabel: 'Back to pass', celebration: earned, seasonCard: { season, day, lane } })
    frame.body.replaceChildren(reveal)
    showPublishedFraming(reveal, props.readCardFraming)
    reveal.querySelector('button')?.focus({ preventScroll: true })
  }
  function wheel() {
    const first = available[0]
    if (!props.featured || !first) return
    const count = available.length
    const slots = available.slice(0, FORGE_SPIN_BATCH_SIZE)
    const { spinTen } = props
    jump.remove()
    navigation.detail('Paint Wheel', `${spinCount(count)} available`)
    showForgeWheel(frame, props.featured, {
      count, turn: first.day + Number(first.lane === 'founder'),
      request: () => props.spin(first),
      requestTen: spinTen && (() => spinTen(slots)),
      feedback: props.feedback,
      complete: colors => {
        slots.forEach((spin, index) => {
          const color = colors[index]
          if (color) receipts.set(forgeSpinSourceId(spin), color)
        })
        if (updatedProgress) {
          const redeemed = slots.flatMap((spin, index) => {
            const color = colors[index]
            return color ? [{ ...spin, color }] : []
          })
          updatedProgress = { ...updatedProgress, spins: [...updatedProgress.spins, ...redeemed] }
        }
        road()
        presentPaint(frame, colors)
      },
    })
  }
  function road() {
    navigation.view(season.title, `${dates.format(season.startsAt)} – ${dates.format(season.endsAt - 1)} UTC`)
    frame.header.append(jump)
    available.length = 0
    const previewBackground = (reward: BackgroundReward, earned: boolean) => showBackgroundReward(frame, navigation, reward, earned, road)
    const actions = { preview, previewBackground, wheel, receipts, available, advanced, season, ready: props.featured !== null }
    const rehearsal = props.rehearsal && createForgeRehearsalControls(props.rehearsal, forgeLevel(progress))
    const seasons = props.seasons?.map(option => option.season.id === season.id
      ? { ...option, progress: updatedProgress } : option)
    const selector = seasonSelector({ ...props, ...(seasons ? { seasons } : {}) }, season, frame.overlay)
    const heading = createUiSurface('div', 'forge-road-heading', 'dense')
    heading.append(overview(props, progress, season), roadLabels(advanced, season, locked))
    const rewards = rewardRoad(progress, actions)
    keepFocusedRewardVisible(rewards, frame.body, heading)
    frame.body.replaceChildren(...(selector ? [selector] : []), ...(rehearsal ? [rehearsal] : []), ...(offers ? [offers] : []), heading, rewards)
    showPublishedFraming(frame.body, props.readCardFraming)
    controls(frame, props, actions)
    navigation.restore()
  }
  road()
  if (props.initialView === 'wheel') wheel()
  if (progress && !offers) queueMicrotask(() => { if (jump.isConnected) centerLevel(frame.body) })
  return frame.overlay
}
