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
const AUTO_SPIN_MS = 650
const AUTO_TURNS = 2
const AUTO_REVEAL_MS = 300
const BADGE_SPACING = 36
const TICK_COUNT = 8
const TICK_ACCELERATION = 1.5
const codes = { Common: 'C', Uncommon: 'U', Rare: 'R', 'Super rare': 'SR' } as const

type SpinActions = {
  readonly turn: number
  readonly request: (index: number) => Promise<PaintColor>
  readonly feedback?: ((emphasis: 'normal' | 'confirm') => void) | undefined
} & (Practice | PassDraw)

interface Practice {
  readonly record: (color: PaintColor) => string
  readonly next: () => void
}

interface PassDraw {
  readonly count: number
  readonly error: string | undefined
  readonly complete: (colors: readonly PaintColor[], error?: string) => void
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

function roll(disc: HTMLElement, sector: PaintWheelSector, turn: number, feedback: SpinActions['feedback'], fast: boolean) {
  const duration = fast ? AUTO_SPIN_MS : SPIN_MS
  const from = disc.style.transform
  // Vary the stop within the confirmed tier, always centering a badge at the pointer.
  const badges = badgeAngles(sector)
  const slot = turn % badges.length
  const angle = (fast ? AUTO_TURNS : TURNS) * FULL_TURN - (badges[slot] ?? sector.start)
  const transform = `rotate(${angle}deg)`
  disc.style.transform = `rotate(${angle % FULL_TURN}deg)`
  if (!disc.isConnected || !disc.animate || disc.closest('[data-graphics-quality="low"]')
    || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return undefined
  const animation = disc.animate([{ transform: from }, { transform }], {
    duration, easing: 'cubic-bezier(.14,.55,.15,1)',
  })
  disc.dataset.rolling = 'true'
  // Space the final clicks farther apart as the disc slows down.
  const timers = Array.from({ length: TICK_COUNT }, (_, index) => window.setTimeout(() => {
    if (disc.isConnected && !document.hidden) feedback?.('normal')
  }, duration * ((index + 1) / (TICK_COUNT + 1)) ** TICK_ACCELERATION))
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

function spinChoice(auto: boolean, play: () => void) {
  const action = createMenuAction('', auto ? 'forge-auto' : 'forge-spin', play, auto ? 'primary' : 'secondary')
  const title = element('strong', '', auto ? 'Auto' : 'Spin ×1')
  if (auto) title.prepend(element('span', 'forge-bolt'))
  action.append(title, element('small', '', auto ? 'Use all spins' : 'Watch the wheel'))
  action.classList.add('forge-choice')
  return action
}

function wheelView(featured: CarId, actions: SpinActions) {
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
  function land(color: PaintColor, index: number, fast: boolean) {
    const sector = sectors.find(slice => slice.rarity === wheelRarity(color))
    if (!sector) throw new Error('Unknown paint rarity')
    status.textContent = 'Rolling for rarity…'
    const rolling = roll(disc, sector, actions.turn + index, actions.feedback, fast)
    const finish = () => {
      disc.dataset.landed = sector.rarity
      reveal(status, color, sector)
      chances.querySelector('[data-winner]')?.removeAttribute('data-winner')
      chances.querySelector(`[data-tier="${codes[sector.rarity]}"]`)?.setAttribute('data-winner', '')
    }
    if (rolling) return rolling.then(finish)
    finish()
    return undefined
  }
  return { content, status, disc, land }
}

export function showForgeWheel(frame: ModalFrame, featured: CarId, actions: SpinActions): void {
  const { content, status, disc, land } = wheelView(featured, actions)
  const back = frame.header.querySelector<HTMLButtonElement>('[data-action=close-dialog]')
  if ('complete' in actions && actions.error) status.textContent = actions.error
  let running = false
  let stopped = false
  const single = spinChoice(false, () => { void submit(false) })
  const auto = spinChoice(true, () => {
    if (!running) void submit(true)
    else {
      stopped = true
      auto.disabled = true
      auto.textContent = 'Stopping…'
    }
  })
  function pending(fast: boolean) {
    running = fast
    if (back) back.disabled = true
    single.disabled = true
    auto.disabled = !fast
    single.setAttribute('aria-busy', 'true')
    if (fast) auto.replaceChildren(element('strong', '', 'Stop'), element('small', '', 'After this spin'))
  }
  function reset(message: string) {
    running = false
    if (back) back.disabled = false
    single.disabled = false
    single.removeAttribute('aria-busy')
    auto.disabled = false
    if (message) {
      status.textContent = message
      auto.replaceChildren(element('strong', '', 'Auto'), element('small', '', 'Use all spins'))
    }
  }
  function finishDraw(colors: PaintColor[], message: string) {
    reset(message)
    const first = colors[0]
    if (!first) return
    if ('complete' in actions) {
      actions.complete(colors, message)
      return
    }
    const next = createMenuAction(actions.record(first), 'forge-next', actions.next, 'primary')
    single.replaceWith(next)
    next.focus({ preventScroll: true })
    if (disc.isConnected) actions.feedback?.('confirm')
  }
  async function submit(fast: boolean) {
    if (single.disabled || !frame.footer.contains(single)) return
    stopped = false
    pending(fast)
    const count = fast && 'count' in actions ? actions.count : 1
    const colors: PaintColor[] = []
    let message = ''
    try {
      while (colors.length < count && !stopped) {
        status.textContent = 'Checking your spin…'
        const color = await actions.request(colors.length)
        if (!isPaintColor(color)) throw new Error('Incomplete wheel result. Reopen the pass to refresh.')
        colors.push(color)
        const rolling = land(color, colors.length - 1, fast)
        if (rolling) await rolling
        if (fast) await pause(count - colors.length)
      }
    } catch (error) {
      message = error instanceof Error ? error.message : 'Could not confirm your spin. Try again.'
    }
    finishDraw(colors, message)
  }
  async function pause(left: number) {
    const subtitle = frame.header.querySelector('.modal-subtitle')
    if (subtitle) subtitle.textContent = left === 1 ? '1 spin available' : `${left} spins available`
    await new Promise(resolve => window.setTimeout(resolve, AUTO_REVEAL_MS))
    if (!disc.isConnected || document.hidden) stopped = true
  }
  frame.body.replaceChildren(content)
  frame.footer.replaceChildren(single)
  if ('complete' in actions && actions.count > 1) frame.footer.append(auto)
  single.focus({ preventScroll: true })
}
