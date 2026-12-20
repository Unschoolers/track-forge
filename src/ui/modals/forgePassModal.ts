import type { CarId } from '@/domain/carId'
import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'
import { FORGE_DAILY_QUESTS, FORGE_LANES, FORGE_PASS, forgeLevel, forgeReward, forgeSpinSourceId, type ForgeProgress, type ForgeReward, type ForgeSpin, isForgeActive } from '@/domain/progression/forgePass'
import { completedQuests, periodIds, QUEST_KINDS, type QuestProgress } from '@/domain/progression/quests'
import { reactionLabel } from '@/domain/progression/reactionLoadout'
import { SLEIGH_SKIN_ID, VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { winterCardReveal } from '@/domain/progression/winterCards'
import { vehicleSkinUrl } from '@/presentation/vehicleBitmapArt'
import { seasonThumbnail, showPublishedFraming, type ReadFraming } from '@/ui/components/seasonCardScene'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { createRaceReaction } from '@/ui/components/raceReaction'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { createRewardProgress } from '@/ui/components/rewardRow'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { showForgeWheel } from './forgePassWheel'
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
  const meter = createRewardProgress('Forge Pass levels', level, FORGE_PASS.levels)
  const status = element('p')
  const today = periodIds(props.now).daily
  if (level >= FORGE_PASS.levels) status.textContent = 'Pass complete. Equip your sleigh in the Green garage.'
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
  readonly wheel: (spin: ForgeSpin) => void
  readonly available: Map<string, ForgeSpin>
  readonly receipts: ReadonlyMap<string, PaintColor>
  readonly ready: boolean
}

const rewardLabels = { earned: 'Earned', won: 'Won', locked: 'Locked', offline: 'Unspent' } as const

/** A level is shared by both lanes, but each prize has its own receipt or unlock. */
function rewardDetail(cell: HTMLElement, state: keyof typeof rewardLabels, title: string, subtitle?: string) {
  cell.dataset.rewardState = state
  const detail = element('span', 'forge-prize')
  const status = element('span', 'forge-prize-status', rewardLabels[state])
  if (state !== 'offline') status.prepend(createRaceIcon(state === 'locked' ? 'lock' : 'check', 'forge-status-icon'))
  detail.append(element('strong', '', title))
  if (subtitle) detail.append(element('small', '', subtitle))
  detail.append(status)
  cell.append(detail)
  return cell
}

function spinCell(spin: ForgeSpin, earned: boolean, actions: RoadActions) {
  const key = forgeSpinSourceId(spin)
  const color = actions.receipts.get(key)
  if (color) {
    const result = element('span', 'forge-cell')
    result.append(createSprayCanIcon(color))
    return rewardDetail(result, 'won', `+1 ${PAINT_COLORS[color].label}`)
  }
  if (earned) actions.available.set(key, spin)
  const wheel = element('span', 'forge-wheel-icon')
  if (!earned || !actions.ready) {
    const cell = element('span', 'forge-cell')
    cell.append(wheel)
    return rewardDetail(cell, earned ? 'offline' : 'locked', '1 spin')
  }
  const action = createMenuAction('', `forge-wheel-${spin.day}-${spin.lane}`, () => actions.wheel(spin))
  action.classList.add('forge-cell')
  action.dataset.rewardState = 'ready'
  action.append(wheel, element('strong', '', 'Spin now'))
  action.setAttribute('aria-label', `Spin now · Level ${spin.day} · ${spin.lane} track`)
  return action
}

function rewardCell(slot: ForgeSpin, earned: boolean, actions: RoadActions) {
  const reward = forgeReward(slot.day, slot.lane)
  if (!reward) return element('span', 'forge-start', earned ? 'Unlocked' : 'First activity')
  if (reward.kind === 'spin') return spinCell(slot, earned, actions)
  const state = earned ? 'earned' : 'locked'
  if (reward.kind === 'card') {
    const card = createMenuAction('', `forge-card-${slot.day}`, () => actions.preview(reward, earned))
    card.classList.add('forge-cell', 'forge-card-preview')
    card.append(seasonThumbnail(reward))
    card.setAttribute('aria-label', `View ${reward.car} ${reward.rarity} card and avatar · ${earned ? 'Earned' : 'Locked · Preview'}`)
    return rewardDetail(card, state, reward.rarity, 'Card + avatar')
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
  if (earned && day === count) row.setAttribute('aria-current', 'step')
  const label = day ? `Level ${day}` : 'First activity'
  row.setAttribute('aria-label', `${label} · ${earned ? 'Earned' : 'Locked'}`)
  row.append(element('span', 'forge-level', day ? String(day) : 'Start'))
  return row
}

function rewardRoad(progress: ForgeProgress | undefined, actions: RoadActions) {
  const road = createUiSurface('ol', 'forge-road', 'dense')
  road.setAttribute('aria-label', 'Rewards by Forge Pass level')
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
  const first = actions.available.values().next().value
  if (isForgeActive(props.now)) {
    const label = `Quests · ${Math.min(completed, FORGE_DAILY_QUESTS)}/${FORGE_DAILY_QUESTS}`
    frame.footer.append(createMenuAction(label, 'forge-quests', props.quests, first ? 'secondary' : 'primary'))
  }
  if (!first) return
  if (!actions.ready) {
    frame.footer.append(element('span', '', 'Refresh your account to spin.'))
    return
  }
  const count = actions.available.size
  const label = count === 1 ? '1 spin ready' : `${count} spins ready`
  frame.footer.append(createMenuAction(label, 'forge-wheel', () => actions.wheel(first), 'primary'))
}

export function createForgePassModal(props: ForgePassProps): HTMLElement {
  const progress = props.progress?.seasonId === seasonId ? props.progress : undefined
  const receipts = new Map(progress?.spins.map(spin => [forgeSpinSourceId(spin), spin.color]))
  const available = new Map<string, ForgeSpin>()
  let returnPoint: { scroll: number; action?: string | undefined } | undefined
  const frame = createModalFrame(FORGE_PASS.title, '', back, 'forge-pass')
  function back() {
    if (returnPoint && !frame.footer.querySelector('[aria-busy=true]')) road()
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
    view(title, description)
  }
  function preview(card: PassCard, earned: boolean) {
    detail(card.rarity, `${FORGE_PASS.title} · ${earned ? 'Earned' : 'Preview'}`)
    const reveal = createRewardReveal(winterCardReveal(card.car, card.rarity, !earned), road, undefined, true,
      { fullscreen: false, neutral: false, continueLabel: 'Back to pass' })
    frame.body.replaceChildren(reveal)
    showPublishedFraming(reveal, props.readCardFraming)
    reveal.querySelector('button')?.focus({ preventScroll: true })
  }
  function wheel(spin: ForgeSpin) {
    if (!props.featured) return
    detail('Paint Wheel', `Day ${spin.day} · ${spin.lane} track`)
    showForgeWheel(frame, props.featured, {
      turn: spin.day + Number(spin.lane === 'founder'),
      request: () => props.spin(spin),
      feedback: props.feedback,
      record: color => {
        const key = forgeSpinSourceId(spin)
        receipts.set(key, color)
        available.delete(key)
        return available.size ? `Next spin (${available.size})` : 'Back to pass'
      },
      next: () => {
        const next = available.values().next().value
        if (next) wheel(next)
        else road()
      },
    })
  }
  function road() {
    view(FORGE_PASS.title, `Forge Pass · ${dates.format(FORGE_PASS.startsAt)} – ${dates.format(FORGE_PASS.endsAt - 1)} UTC`)
    available.clear()
    const actions = { preview, wheel, receipts, available, ready: props.featured !== null }
    const labels = element('div', 'forge-row forge-labels')
    labels.append(element('span', '', 'Level'), element('span', '', 'Free'), element('span', '', 'Founder'))
    frame.body.replaceChildren(overview(props, progress), labels, rewardRoad(progress, actions))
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
  const requested = props.initialView === 'wheel' && available.values().next().value
  if (requested) wheel(requested)
  return frame.overlay
}
