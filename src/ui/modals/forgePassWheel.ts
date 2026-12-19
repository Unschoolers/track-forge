import type { CarId } from '@/domain/carId'
import { PAINT_COLORS, paintOwner, type PaintColor } from '@/domain/progression/carPaint'
import type { ForgeSpin } from '@/domain/progression/forgePass'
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

interface SpinActions {
  readonly request: (spin: ForgeSpin) => Promise<PaintColor>
  readonly record: (color: PaintColor) => number
  readonly next: () => void
  readonly feedback: ((emphasis: 'normal' | 'confirm') => void) | undefined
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

function roll(disc: HTMLElement, sector: PaintWheelSector, spin: ForgeSpin, feedback: SpinActions['feedback']) {
  const from = disc.style.transform
  // Vary the stop within the confirmed tier, always centering a badge at the pointer.
  const badges = badgeAngles(sector)
  const slot = (spin.day + Number(spin.lane === 'founder')) % badges.length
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

function reveal(status: HTMLElement, disc: HTMLElement, color: PaintColor, { rarity }: PaintWheelSector) {
  disc.dataset.landed = rarity
  status.dataset.tier = codes[rarity]
  const detail = element('span', 'forge-wheel-award')
  detail.append(createSprayCanIcon(color), `+1 ${PAINT_COLORS[color].label} · ${paintOwner(color)} car`)
  status.replaceChildren(element('strong', '', rarity), detail)
}

export function showForgeWheel(frame: ModalFrame, featured: CarId, spin: ForgeSpin, actions: SpinActions): void {
  const content = createUiSurface('section', 'forge-wheel-view', 'dense')
  const sectors = paintWheelSectors(featured)
  const { shell, disc } = wheelArt(sectors)
  const info = element('div', 'forge-wheel-info')
  const status = element('div', 'forge-wheel-status')
  status.append(element('span', 'forge-wheel-caption', 'Win one paint can'))
  status.setAttribute('role', 'status')
  const chances = odds(sectors)
  info.append(status, chances)
  content.append(shell, info)
  const action = createMenuAction('Spin wheel', 'forge-spin', () => { void submit() }, 'primary')
  async function submit() {
    if (action.disabled) return
    action.disabled = true
    action.setAttribute('aria-busy', 'true')
    status.textContent = 'Checking your spin…'
    let color: PaintColor
    try {
      color = await actions.request(spin)
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not confirm your spin. Try again.'
      action.disabled = false
      action.removeAttribute('aria-busy')
      action.textContent = 'Retry spin'
      return
    }
    const count = actions.record(color)
    const rarity = wheelRarity(color)
    const sector = sectors.find(slice => slice.rarity === rarity)
    if (!sector) throw new Error('Unknown paint rarity')
    action.textContent = 'Spinning…'
    status.textContent = 'Rolling for rarity…'
    const rolling = roll(disc, sector, spin, actions.feedback)
    if (rolling) await rolling
    reveal(status, disc, color, sector)
    chances.querySelector(`[data-tier="${codes[rarity]}"]`)?.setAttribute('data-winner', '')
    const next = createMenuAction(count ? `Next spin (${count})` : 'Back to pass', 'forge-next', actions.next, 'primary')
    action.replaceWith(next)
    if (next.isConnected) {
      next.focus({ preventScroll: true })
      actions.feedback?.('confirm')
    }
  }
  frame.body.replaceChildren(content)
  frame.footer.replaceChildren(action)
  action.focus({ preventScroll: true })
}
