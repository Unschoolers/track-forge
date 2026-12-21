import { PASS_NAME } from '@/domain/gameBrand'
import type { CarId } from '@/domain/carId'
import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'
import { FORGE_DAILY_QUESTS, FORGE_LANES, FORGE_PASS, FORGE_SPIN_BATCH_SIZE, forgeLevel, forgeReward, forgeSpinSourceId, type ForgeProgress, type ForgeReward, type ForgeSpin, isForgeActive } from '@/domain/progression/forgePass'
import { completedQuests, periodIds, QUEST_KINDS, type QuestProgress } from '@/domain/progression/quests'
import { reactionLabel } from '@/domain/progression/reactionLoadout'
import { SLEIGH_SKIN_ID, VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { winterCardReveal } from '@/domain/progression/winterCards'
import { vehicleSkinUrl } from '@/presentation/vehicleBitmapArt'
import { seasonThumbnail, showPublishedFraming, type ReadFraming } from '@/ui/components/seasonCardScene'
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

export interface ForgePassProps {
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
const seasonId = FORGE_PASS.id
const vehicle = VEHICLE_SKINS[SLEIGH_SKIN_ID]

function artwork(src: string) {
  const image = element('img')
  image.src = src
  image.alt = ''
  image.decoding = 'async'
  return image
}

function overview(props: ForgePassProps, progress: ForgeProgress | undefined) {
  const hero = createUiSurface('section', 'forge-hero', 'artwork')
  const title = element('div', 'forge-headline')
  title.append(element('span', '', `Level ${FORGE_PASS.levels} · Legendary`), element('strong', '', vehicle.label))
  const sleigh = artwork(vehicleSkinUrl(vehicle.car, SLEIGH_SKIN_ID))
  const level = forgeLevel(progress)
  const meter = createRewardProgress(`${PASS_NAME} levels`, level, FORGE_PASS.levels)
  const status = element('p')
  const today = periodIds(props.now).daily
  if (level >= FORGE_PASS.levels) status.textContent = props.advanced === false ? 'Pass complete.' : 'Pass complete. Equip your sleigh in the Green garage.'
  else if (props.now >= FORGE_PASS.endsAt) status.textContent = 'Season ended. Your earned spins are still available.'
  else if (progress?.days.includes(today)) {
    status.textContent = 'Today’s level is earned. Finish a Weekly Cup for a catch-up level.'
  } else {
    status.textContent = `Complete any ${FORGE_DAILY_QUESTS} of ${QUEST_KINDS.length} daily quests for a level. Finish a Weekly Cup for a catch-up level.`
  }
  hero.append(title, sleigh, meter, status)
  return hero
}

interface RoadActions {
  readonly preview: (card: PassCard, earned: boolean) => void
  readonly wheel: () => void
  readonly advanced: boolean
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

function rewardCell(slot: ForgeSpin, reached: boolean, actions: RoadActions) {
  const gated = reached && slot.lane === 'founder' && !actions.advanced
  const earned = reached && !gated
  const reward = forgeReward(slot.day, slot.lane)
  if (!reward) return element('span', 'forge-start', earned ? 'Unlocked' : 'First activity')
  if (reward.kind === 'spin') return spinCell(slot, earned, actions)
  const state = earned ? 'earned' : 'locked'
  if (reward.kind === 'card') {
    const card = createMenuAction('', `forge-card-${slot.day}`, () => actions.preview(reward, earned))
    card.classList.add('forge-cell', 'forge-card-preview')
    card.append(seasonThumbnail(reward))
    card.setAttribute('aria-label', `View ${reward.car} ${reward.rarity} card and avatar · ${earned ? 'Earned' : 'Locked · Preview'}`)
    return rewardDetail(card, gated ? 'preview' : state, reward.rarity, 'Card + avatar')
  }
  const prize = element('span', 'forge-cell')
  if (reward.kind === 'reaction') {
    prize.append(createRaceReaction(reward.id, true))
    return rewardDetail(prize, state, reactionLabel(reward.id))
  }
  prize.append(artwork(vehicleSkinUrl(vehicle.car, SLEIGH_SKIN_ID)))
  return rewardDetail(prize, state, vehicle.label)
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
  road.setAttribute('aria-label', `Rewards by ${PASS_NAME} level`)
  const count = forgeLevel(progress)
  for (let day = 0; day <= FORGE_PASS.levels; day++) {
    const earned = Boolean(progress) && day <= count
    const row = levelRow(day, count, earned)
    for (const lane of FORGE_LANES) row.append(rewardSurface(rewardCell({ day, lane, seasonId }, earned, actions)))
    road.append(row)
  }
  return road
}

function controls(frame: ModalFrame, props: ForgePassProps, actions: RoadActions) {
  const today = periodIds(props.now).daily
  const completed = props.daily.id === today ? completedQuests(props.daily, 'daily') : 0
  const count = actions.available.length
  if (isForgeActive(props.now) || props.rehearsal?.active) {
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
  const labels = body.querySelector('.forge-labels')?.clientHeight ?? 0
  body.scrollTop += row.top - body.getBoundingClientRect().top + (row.height - body.clientHeight - labels) * HALF
}

function levelControl(body: HTMLElement, level: number) {
  const jump = createMenuAction('', 'forge-level', () => centerLevel(body))
  const numbers = element('span')
  numbers.append(element('strong', '', String(level)), ` / ${FORGE_PASS.levels}`)
  jump.setAttribute('aria-label', `Jump to current level ${level} of ${FORGE_PASS.levels}`)
  jump.append(element('small', '', 'LEVEL'), numbers)
  return jump
}

function roadLabels(advanced: boolean) {
  const labels = element('div', 'forge-row forge-labels')
  const lane = element('span', '', 'Advanced')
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

export function createForgePassModal(props: ForgePassProps): HTMLElement {
  const progress = props.progress?.seasonId === seasonId ? props.progress : undefined
  const receipts = new Map(progress?.spins.map(spin => [forgeSpinSourceId(spin), spin.color]))
  const available: ForgeSpin[] = []
  const advanced = props.advanced ?? true
  let returnPoint: { scroll: number; action?: string | undefined } | undefined
  const frame = createModalFrame(FORGE_PASS.title, '', back, 'forge-pass')
  frame.overlay.dataset.passTier = advanced ? 'advanced' : 'regular'
  const jump = levelControl(frame.body, forgeLevel(progress))
  function back() {
    if (frame.overlay.querySelector('[aria-busy=true]')) return
    if (returnPoint) road()
    else props.close()
  }
  const dates = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
  const subtitle = frame.header.querySelector('.modal-subtitle')
  function view(title: string, description: string) {
    setModalTitle(frame, title)
    if (subtitle) subtitle.textContent = description
    frame.footer.replaceChildren()
  }
  function detail(title: string, description: string) {
    const action = frame.overlay.querySelector<HTMLElement>(':focus')?.dataset.action
    returnPoint ??= { scroll: frame.body.scrollTop, action }
    jump.remove()
    view(title, description)
  }
  function preview(card: PassCard, earned: boolean) {
    detail(card.rarity, `${FORGE_PASS.title} · ${earned ? 'Earned' : 'Preview'}`)
    const reveal = createRewardReveal(winterCardReveal(card.car, card.rarity, !earned), road, undefined, !earned,
      { fullscreen: false, neutral: false, continueLabel: 'Back to pass', celebration: earned })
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
    detail('Paint Wheel', `${spinCount(count)} available`)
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
        road()
        presentPaint(frame, colors)
      },
    })
  }
  function road() {
    view(FORGE_PASS.title, `${dates.format(FORGE_PASS.startsAt)} – ${dates.format(FORGE_PASS.endsAt - 1)} UTC`)
    frame.header.append(jump)
    available.length = 0
    const actions = { preview, wheel, receipts, available, advanced, ready: props.featured !== null }
    const rehearsal = props.rehearsal && createForgeRehearsalControls(props.rehearsal, forgeLevel(progress))
    frame.body.replaceChildren(...(rehearsal ? [rehearsal] : []), overview(props, progress), roadLabels(advanced), rewardRoad(progress, actions))
    showPublishedFraming(frame.body, props.readCardFraming)
    controls(frame, props, actions)
    if (returnPoint) {
      frame.body.scrollTop = returnPoint.scroll
      const action = frame.overlay.querySelector<HTMLElement>(`[data-action="${returnPoint.action}"]`)
      const target = action ?? frame.header.querySelector('button')
      target?.focus({ preventScroll: true })
      returnPoint = undefined
    }
  }
  road()
  if (props.initialView === 'wheel') wheel()
  if (progress) queueMicrotask(() => { if (jump.isConnected) centerLevel(frame.body) })
  return frame.overlay
}
