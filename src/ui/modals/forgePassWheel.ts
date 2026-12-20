import { FORGE_SPIN_BATCH_SIZE } from '@/domain/progression/forgePass'
import { isPaintColor } from '@/domain/progression/paintColors'
import type { CarId } from '@/domain/carId'
import { PAINT_COLORS, paintOwner, type PaintColor } from '@/domain/progression/carPaint'
import { paintWheelSectors, wheelRarity, type PaintWheelSector } from '@/domain/progression/paintWheel'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import type { ModalFrame } from './modalFrame'
import '@/styles/forge-wheel.css'

const FULL_TURN = 360
const TURNS = 5
const MIDPOINT = .5
const START_ANGLE = 74
const SPIN_MS = 2650
const BADGE_SPACING = 36
const TICK_COUNT = 8
const TICK_ACCELERATION = 1.5
const codes = { Common: 'C', Uncommon: 'U', Rare: 'R', 'Super rare': 'SR' } as const

type SpinActions = {
  readonly turn: number
  readonly request: () => Promise<PaintColor>
  readonly feedback?: ((emphasis: 'normal' | 'confirm') => void) | undefined
} & (Practice | PassDraw)

interface Practice {
  readonly record: (color: PaintColor) => string
  readonly next: () => void
}

interface PassDraw {
  readonly count: number
  readonly requestTen?: (() => Promise<readonly PaintColor[]>) | undefined
  readonly complete: (colors: readonly PaintColor[]) => void
}

function badgeAngles({ start, end }: PaintWheelSector) {
  const span = end - start
  const badges = Math.max(1, Math.round(span / BADGE_SPACING))
  return Array.from({ length: badges }, (_, i) => start + span * (i + MIDPOINT) / badges)
}

function decorateArc(disc: HTMLElement, sector: PaintWheelSector) {
  const arc = element('div', 'forge-wheel-arc')
  arc.dataset.tier = codes[sector.rarity]
  for (const angle of badgeAngles(sector)) {
    const badge = element('span', 'forge-wheel-badge', codes[sector.rarity])
    badge.style.transform = `rotate(${angle}deg)`
    arc.append(badge)
  }
  disc.append(arc)
}

function wheelArt(sectors: readonly PaintWheelSector[]) {
  const shell = createUiSurface('div', 'forge-wheel', 'artwork')
  shell.setAttribute('aria-hidden', 'true')
  const disc = element('div', 'forge-wheel-disc')
  disc.style.transform = `rotate(${START_ANGLE}deg)`
  disc.style.backgroundImage = `conic-gradient(${sectors.map(({ rarity, start, end }) =>
    `var(--wheel-${codes[rarity]}) ${start}deg ${end}deg`).join(', ')})`
  for (const sector of sectors) decorateArc(disc, sector)
  shell.append(disc)
  return { shell, disc }
}

function odds(sectors: readonly PaintWheelSector[]) {
  const list = createUiSurface('section', 'forge-odds', 'dense')
  list.setAttribute('aria-label', 'Chance per spin')
  for (const { rarity, percentage } of sectors) {
    const entry = element('div')
    entry.dataset.tier = codes[rarity]
    entry.append(element('span', '', rarity), element('strong', '', `${percentage}%`))
    list.append(entry)
  }
  return list
}

function roll(disc: HTMLElement, sector: PaintWheelSector, turn: number, feedback: SpinActions['feedback']) {
  const from = disc.style.transform
  // Vary the stop within the confirmed tier, always centering a badge at the pointer.
  const badges = badgeAngles(sector)
  const slot = turn % badges.length
  const angle = TURNS * FULL_TURN - (badges[slot] ?? sector.start)
  const transform = `rotate(${angle}deg)`
  disc.style.transform = transform
  if (!disc.isConnected || !disc.animate || disc.closest('[data-graphics-quality="low"]')
    || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined
  const animation = disc.animate([{ transform: from }, { transform }], {
    duration: SPIN_MS, easing: 'cubic-bezier(.14,.55,.15,1)',
  })
  disc.dataset.rolling = 'true'
  // Space the final clicks farther apart as the disc slows down.
  const timers = Array.from({ length: TICK_COUNT }, (_, index) => window.setTimeout(() => {
    if (disc.isConnected && !document.hidden) feedback?.('normal')
  }, SPIN_MS * ((index + 1) / (TICK_COUNT + 1)) ** TICK_ACCELERATION))
  const finish = () => {
    for (const timer of timers) window.clearTimeout(timer)
    delete disc.dataset.rolling
  }
  return animation.finished.then(finish, finish)
}

function reveal(status: HTMLElement, color: PaintColor, { rarity }: PaintWheelSector) {
  status.dataset.tier = codes[rarity]
  const detail = element('span', 'forge-wheel-award')
  detail.append(createSprayCanIcon(color), `+1 ${PAINT_COLORS[color].label} · ${paintOwner(color)} car`)
  status.replaceChildren(element('strong', '', rarity), detail)
}

function confirmedPaint(colors: readonly PaintColor[], count: number) {
  const first = colors[0]
  if (!first || colors.length !== count || !colors.every(isPaintColor)) {
    throw new Error('Incomplete wheel result. Reopen the pass to refresh.')
  }
  return first
}

function spinChoice(batch: boolean, play: () => void) {
  const action = createMenuAction('', batch ? 'forge-spin-ten' : 'forge-spin', play, batch ? 'primary' : 'secondary')
  const title = element('strong', '', batch ? `Spin ×${FORGE_SPIN_BATCH_SIZE}` : 'Spin ×1')
  if (batch) title.prepend(element('span', 'forge-bolt'))
  action.append(title, element('small', '', batch ? 'Instant results' : 'Watch the wheel'))
  action.classList.add('forge-choice')
  return action
}

export function showForgeWheel(frame: ModalFrame, featured: CarId, actions: SpinActions): void {
  const content = createUiSurface('section', 'forge-wheel-view', 'dense')
  const sectors = paintWheelSectors(featured)
  const { shell, disc } = wheelArt(sectors)
  const info = element('div', 'forge-wheel-info')
  const status = element('div', 'forge-wheel-status')
  status.append(element('span', 'forge-wheel-caption', 'One paint can per spin'))
  status.setAttribute('role', 'status')
  const chances = odds(sectors)
  info.append(status, chances)
  content.append(shell, info)
  const back = frame.header.querySelector<HTMLButtonElement>('[data-action=close-dialog]')
  const single = spinChoice(false, () => { void submit(single) })
  const batch = spinChoice(true, () => { void submit(batch) })
  const requestTen = 'complete' in actions ? actions.requestTen : undefined
  const canBatch = requestTen && 'count' in actions && actions.count >= FORGE_SPIN_BATCH_SIZE
  function pending(active?: HTMLButtonElement) {
    if (back) back.disabled = Boolean(active)
    single.disabled = Boolean(active)
    batch.disabled = Boolean(active) || !canBatch
    if (active) active.setAttribute('aria-busy', 'true')
  }
  async function submit(action: HTMLButtonElement) {
    if (action.disabled || !frame.footer.contains(action)) return
    pending(action)
    const instant = action === batch && requestTen
    status.textContent = instant ? 'Checking your spins…' : 'Checking your spin…'
    let colors: readonly PaintColor[]
    let color: PaintColor
    try {
      colors = instant ? await instant() : [await actions.request()]
      color = confirmedPaint(colors, instant ? FORGE_SPIN_BATCH_SIZE : 1)
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not confirm your spin. Try again.'
      action.removeAttribute('aria-busy')
      pending()
      return
    }
    const sector = sectors.find(slice => slice.rarity === wheelRarity(color))
    if (!sector) throw new Error('Unknown paint rarity')
    if (!instant) {
      status.textContent = 'Rolling for rarity…'
      const rolling = roll(disc, sector, actions.turn, actions.feedback)
      if (rolling) await rolling
      disc.dataset.landed = sector.rarity
    }
    if (back) back.disabled = false
    if ('complete' in actions) {
      actions.complete(colors)
      return
    }
    reveal(status, color, sector)
    chances.querySelector(`[data-tier="${codes[sector.rarity]}"]`)?.setAttribute('data-winner', '')
    const next = createMenuAction(actions.record(color), 'forge-next', actions.next, 'primary')
    single.replaceWith(next)
    next.focus({ preventScroll: true })
    if (disc.isConnected) actions.feedback?.('confirm')
  }
  frame.body.replaceChildren(content)
  frame.footer.replaceChildren(single)
  if (requestTen) frame.footer.append(batch)
  pending()
  single.focus({ preventScroll: true })
}
