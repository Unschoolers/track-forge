import { CAR_IDS, type CarId } from '@/domain/carId'
import { CAR_PALETTE, PAINT_COLORS, PAINT_RARITIES, paintDropRate, paintOwner, paintRarity, type PaintColor } from '@/domain/progression/carPaint'
import type { ForgeSpin } from '@/domain/progression/forgePass'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import type { ModalFrame } from './modalFrame'

const FULL_TURN = 360
const PERCENT = 100
const TURNS = 4
const MIDPOINT = .5

/** Arc lengths reflect the same car and conditional rarity odds used by the server. */
function paintSectors(featured: CarId) {
  let angle = 0
  return CAR_IDS.flatMap(car => CAR_PALETTE[car].map(color => {
    const percentage = paintDropRate(car, color, featured)
    if (percentage === undefined) throw new Error('Missing wheel odds')
    const start = angle
    angle += FULL_TURN * percentage / (PERCENT * CAR_IDS.length)
    return { color, start, end: angle }
  }))
}

function wheelArt(featured: CarId) {
  const sectors = paintSectors(featured)
  const shell = createUiSurface('div', 'forge-wheel', 'artwork')
  shell.setAttribute('aria-hidden', 'true')
  const disc = element('div', 'forge-wheel-disc')
  const hub = element('div', 'forge-wheel-hub')
  hub.append(createSprayCanIcon())
  disc.style.backgroundImage = `conic-gradient(${sectors.map(({ color, start, end }) =>
    `${PAINT_COLORS[color].swatch} ${start}deg ${end}deg`).join(', ')})`
  shell.append(disc, hub)
  const land = (color: PaintColor) => {
    const sector = sectors.find(slice => slice.color === color)
    if (!sector) throw new Error('Unknown paint award')
    const angle = TURNS * FULL_TURN - (sector.start + sector.end) * MIDPOINT
    disc.style.setProperty('--forge-angle', `${angle}deg`)
    disc.dataset.landed = color
    hub.replaceChildren(createSprayCanIcon(color))
  }
  return { shell, land }
}

function odds(featured: CarId) {
  const list = createUiSurface('section', 'forge-odds', 'dense')
  list.setAttribute('aria-label', 'Odds per car')
  list.append(element('strong', '', 'Rarity'), element('strong', '', 'Other cars'), element('strong', '', `${featured} car`))
  const other = CAR_IDS.find(car => car !== featured)
  if (!other) throw new Error('Missing regular car')
  for (const [index, rarity] of PAINT_RARITIES.entries()) {
    list.append(element('span', '', rarity))
    for (const car of [other, featured]) {
      const color = CAR_PALETTE[car][index]
      if (color) list.append(element('span', '', `${paintDropRate(car, color, featured)}%`))
    }
  }
  return list
}

interface SpinActions {
  readonly request: (spin: ForgeSpin) => Promise<PaintColor>
  readonly record: (color: PaintColor) => number
  readonly next: () => void
}

export function showForgeWheel(frame: ModalFrame, featured: CarId, spin: ForgeSpin, actions: SpinActions): void {
  const content = createUiSurface('section', 'forge-wheel-view', 'dense')
  const art = wheelArt(featured)
  const info = element('div', 'forge-wheel-info')
  const status = element('strong', 'forge-wheel-status', 'Win one paint can')
  status.setAttribute('role', 'status')
  info.append(status, element('span', '', `Each car has a ${PERCENT / CAR_IDS.length}% chance. Then the wheel selects a rarity.`), odds(featured))
  content.append(art.shell, info)
  const action = createMenuAction('Spin wheel', 'forge-spin', () => { void submit() }, 'primary')
  async function submit() {
    if (action.disabled) return
    action.disabled = true
    action.setAttribute('aria-busy', 'true')
    status.textContent = 'Checking your spin…'
    try {
      const color = await actions.request(spin)
      const count = actions.record(color)
      art.land(color)
      const car = paintOwner(color)
      status.textContent = `+1 ${PAINT_COLORS[color].label} · ${paintRarity(car, color)} · ${car} car`
      const next = createMenuAction(count ? `Next spin (${count})` : 'Back to pass', 'forge-next', actions.next, 'primary')
      action.replaceWith(next)
      next.focus({ preventScroll: true })
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not confirm your spin. Try again.'
      action.disabled = false
      action.removeAttribute('aria-busy')
      action.textContent = 'Retry spin'
    }
  }
  frame.body.replaceChildren(content)
  frame.footer.replaceChildren(action)
  action.focus({ preventScroll: true })
}
