import type { CarId } from '@/domain/model'
import { CAR_SPECS } from '@/domain/config'
import { playerPerformanceValues } from '@/domain/race/playerTuning'
import { DEFAULT_PLAYER_BUILDS, PLAYER_ATTRIBUTES, PLAYER_STAT_BUDGET, PLAYER_STAT_MIN, PLAYER_STAT_MAX, type PlayerAttribute, type PlayerStatAllocation } from '@/domain/race/playerStatAllocation'
import { createHomeHeroIcon } from '@/ui/components/homeNavigationIcon'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

const labels: Record<PlayerAttribute, string> = {
  speed: 'Top speed', acceleration: 'Acceleration', handling: 'Handling', braking: 'Braking', offroad: 'Off-road',
}
const ACCELERATION_DECIMAL_FACTOR = 10
const GRIP_DECIMAL_PLACES = 2

export function performanceReadouts(car: CarId, build: PlayerStatAllocation): Record<PlayerAttribute, string> {
  const stats = playerPerformanceValues(car, build)
  return {
    speed: `${Math.round(stats.speed)} u/s`,
    acceleration: `${Math.round(stats.acceleration * ACCELERATION_DECIMAL_FACTOR) / ACCELERATION_DECIMAL_FACTOR} u/s²`,
    handling: stats.handling.toFixed(GRIP_DECIMAL_PLACES),
    braking: stats.braking.toFixed(GRIP_DECIMAL_PLACES),
    offroad: `${Math.round(stats.offroad)} u/s`,
  }
}

export function setRematchLabel(control: HTMLButtonElement, text: string): void {
  const label = [...control.childNodes].find(node => node.nodeType === Node.TEXT_NODE)
  if (label) label.textContent = text
  if (!control.querySelector('.home-hero-icon')) control.prepend(createHomeHeroIcon('race'))
}

function createTuningRow(attribute: PlayerAttribute, onChange: (attribute: PlayerAttribute, delta: number) => void,
  rematch: boolean) {
  const row = element('div', 'garage-stat-row')
  const label = element('span', 'garage-stat-label', labels[attribute])
  const value = element('strong', 'garage-stat-value')
  const meter = element('span', 'garage-stat-meter')
  meter.setAttribute('aria-hidden', 'true')
  const slider = rematch ? element('input', 'garage-stat-slider') : undefined
  if (slider) {
    slider.type = 'range'
    slider.min = String(PLAYER_STAT_MIN)
    slider.max = String(PLAYER_STAT_MAX)
    slider.setAttribute('aria-label', labels[attribute])
    slider.addEventListener('input', () => {
      const current = Number(value.textContent)
      const target = Math.min(slider.valueAsNumber, Number(slider.dataset.limit))
      slider.valueAsNumber = target
      if (target !== current) onChange(attribute, target - current)
    })
    row.append(slider)
  }
  const segments = Array.from({ length: PLAYER_STAT_MAX }, () => element('span'))
  meter.append(...segments)
  const minus = createMenuAction('−', `garage-minus-${attribute}`, () => onChange(attribute, -1))
  const plus = createMenuAction('+', `garage-plus-${attribute}`, () => onChange(attribute, 1))
  minus.setAttribute('aria-label', `Decrease ${labels[attribute]}`)
  plus.setAttribute('aria-label', `Increase ${labels[attribute]}`)
  row.append(label, meter)
  if (rematch) {
    const stepper = createUiSurface('div', 'garage-stat-stepper')
    stepper.append(minus, value, plus)
    row.append(stepper)
  } else row.append(minus, value, plus)
  return { row, attribute, minus, plus, value, segments, slider }
}

export function createGarageTuningPanel(onChange: (attribute: PlayerAttribute, delta: number) => void, rematch = false) {
  const panel = rematch ? createUiSurface('section', 'garage-rematch-stats', 'dense') : createUiSurface('section', 'garage-stat-panel')
  panel.setAttribute('aria-label', 'Player tuning points')
  const heading = element('div', 'garage-budget')
  const count = element('strong', 'garage-budget-count')
  const budgetDetails = element('div', 'garage-budget-details')
  const tuneContext = element('span', 'garage-tune-context')
  const budgetHelp = element('span', 'garage-budget-help')
  const budgetLabel = element('span', 'garage-budget-label', 'Points available')
  const units = element('p', 'garage-budget-help', 'Physics parameters · u = simulation unit')
  if (rematch) {
    const budget = element('div', 'garage-budget-line')
    budget.setAttribute('aria-live', 'polite')
    budget.append(count, budgetLabel)
    budgetDetails.append(budget, budgetHelp)
    heading.append(budgetDetails)
    panel.append(heading)
  } else {
    count.setAttribute('aria-live', 'polite')
    budgetDetails.append(tuneContext, budgetLabel, budgetHelp)
    heading.append(budgetDetails, count)
    panel.append(heading, units)
  }
  const rows = PLAYER_ATTRIBUTES.map(attribute => createTuningRow(attribute, onChange, rematch))
  panel.append(...rows.map(({ row }) => row))
  const tuningDetails = element('details', 'garage-tune-details')
  const summary = element('summary', undefined, 'Numeric details')
  const legend = element('p', 'garage-meter-legend', 'Factory points · added points · removed factory points')
  tuningDetails.append(summary)
  if (rematch) {
    summary.append(createRaceIcon('back', 'garage-numeric-chevron'))
    tuningDetails.append(units)
  }
  const detailRows = new Map<PlayerAttribute, HTMLElement>()
  for (const attribute of PLAYER_ATTRIBUTES) {
    const detail = element('p', 'garage-tune-detail')
    detailRows.set(attribute, detail)
    tuningDetails.append(detail)
  }
  if (rematch) tuningDetails.append(legend)
  panel.append(tuningDetails)
  if (!rematch) panel.append(legend)

  function update(selected: CarId, build: PlayerStatAllocation, available: number): void {
    count.textContent = String(available)
    if (rematch) budgetLabel.textContent = available === 1 ? 'point available' : 'points available'
    else count.setAttribute('aria-label', `${available} of ${PLAYER_STAT_BUDGET} points available`)
    budgetHelp.textContent = available > 0 ? 'Spend or keep your remaining points.' : 'Remove a point to redistribute it.'
    count.dataset.available = String(available > 0)
    const readouts = performanceReadouts(selected, build)
    const factoryReadouts = performanceReadouts(selected, DEFAULT_PLAYER_BUILDS[selected])
    tuneContext.textContent = `${CAR_SPECS[selected].name} · ${CAR_SPECS[selected].role}`
    for (const { attribute, minus, plus, value, segments, slider } of rows) {
      const detail = detailRows.get(attribute)
      if (detail) detail.textContent = `${labels[attribute]} · Factory ${factoryReadouts[attribute]} · Current ${readouts[attribute]}`
      const points = build[attribute]
      const factory = DEFAULT_PLAYER_BUILDS[selected][attribute]
      if (slider) {
        slider.valueAsNumber = points
        slider.dataset.limit = String(points + available)
      }
      value.textContent = String(points)
      value.setAttribute('aria-label', `${labels[attribute]}: ${points} of ${PLAYER_STAT_MAX}, factory ${factory}`)
      minus.disabled = points <= PLAYER_STAT_MIN
      plus.disabled = points >= PLAYER_STAT_MAX || available <= 0
      for (const [index, segment] of segments.entries()) {
        segment.classList.toggle('filled', index < points && index < factory)
        segment.classList.toggle('added', index >= factory && index < points)
        segment.classList.toggle('removed', index >= points && index < factory)
      }
    }
  }

  return { element: panel, heading, update }
}
