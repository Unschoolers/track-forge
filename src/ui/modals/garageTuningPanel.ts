import type { CarId } from '@/domain/model'
import { CAR_SPECS } from '@/domain/config'
import { playerPerformanceValues } from '@/domain/race/playerTuning'
import { DEFAULT_PLAYER_BUILDS, PLAYER_ATTRIBUTES, PLAYER_STAT_BUDGET, PLAYER_STAT_MIN, PLAYER_STAT_MAX, type PlayerAttribute, type PlayerStatAllocation } from '@/domain/race/playerStatAllocation'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

const labels: Record<PlayerAttribute, string> = {
  speed: 'Top speed', acceleration: 'Acceleration', handling: 'Handling', braking: 'Braking', offroad: 'Off-road',
}

export function performanceReadouts(car: CarId, build: PlayerStatAllocation): Record<PlayerAttribute, string> {
  const stats = playerPerformanceValues(car, build)
  return {
    speed: `${Math.round(stats.speed)} u/s`,
    acceleration: `${Math.round(stats.acceleration * 10) / 10} u/s²`,
    handling: stats.handling.toFixed(2),
    braking: stats.braking.toFixed(2),
    offroad: `${Math.round(stats.offroad)} u/s`,
  }
}

export function createGarageTuningPanel(onChange: (attribute: PlayerAttribute, delta: number) => void) {
  const panel = createUiSurface('section', 'garage-stat-panel')
  panel.setAttribute('aria-label', 'Player tuning points')
  const heading = element('div', 'garage-budget')
  const count = element('strong', 'garage-budget-count')
  count.setAttribute('aria-live', 'polite')
  const budgetDetails = element('div', 'garage-budget-details')
  const tuneContext = element('span', 'garage-tune-context')
  const budgetHelp = element('span', 'garage-budget-help')
  budgetDetails.append(tuneContext, element('span', 'garage-budget-label', 'Points available'), budgetHelp)
  heading.append(budgetDetails, count)
  panel.append(heading, element('p', 'garage-budget-help', 'Physics parameters · u = simulation unit'))
  const rows = PLAYER_ATTRIBUTES.map(attribute => {
    const row = element('div', 'garage-stat-row')
    const label = element('span', 'garage-stat-label', labels[attribute])
    const value = element('strong', 'garage-stat-value')
    const meter = element('span', 'garage-stat-meter')
    meter.setAttribute('aria-hidden', 'true')
    const segments = Array.from({ length: PLAYER_STAT_MAX }, () => element('span'))
    meter.append(...segments)
    const change = (delta: number) => onChange(attribute, delta)
    const minus = createMenuAction('−', `garage-minus-${attribute}`, () => change(-1))
    const plus = createMenuAction('+', `garage-plus-${attribute}`, () => change(1))
    minus.setAttribute('aria-label', `Decrease ${labels[attribute]}`)
    plus.setAttribute('aria-label', `Increase ${labels[attribute]}`)
    row.append(label, meter, minus, value, plus)
    panel.append(row)
    return { attribute, label, minus, plus, value, segments }
  })
  const tuningDetails = element('details', 'garage-tune-details')
  tuningDetails.append(element('summary', undefined, 'Numeric details'))
  const detailRows = new Map<PlayerAttribute, HTMLElement>()
  for (const attribute of PLAYER_ATTRIBUTES) {
    const detail = element('p', 'garage-tune-detail')
    detailRows.set(attribute, detail)
    tuningDetails.append(detail)
  }
  panel.append(tuningDetails, element('p', 'garage-meter-legend', 'Factory points · added points · removed factory points'))

  function update(selected: CarId, build: PlayerStatAllocation, available: number): void {
    count.textContent = String(available)
    count.setAttribute('aria-label', `${available} of ${PLAYER_STAT_BUDGET} points available`)
    budgetHelp.textContent = available > 0 ? 'Spend or keep your remaining points.' : 'Remove a point to redistribute it.'
    count.dataset.available = String(available > 0)
    const readouts = performanceReadouts(selected, build)
    const factoryReadouts = performanceReadouts(selected, DEFAULT_PLAYER_BUILDS[selected])
    tuneContext.textContent = `${CAR_SPECS[selected].name} · ${CAR_SPECS[selected].role}`
    for (const { attribute, label, minus, plus, value, segments } of rows) {
      label.textContent = labels[attribute]
      const detail = detailRows.get(attribute)
      if (detail) detail.textContent = `${labels[attribute]} · Factory ${factoryReadouts[attribute]} · Current ${readouts[attribute]}`
      const points = draft[selected][attribute]
      const factory = DEFAULT_PLAYER_BUILDS[selected][attribute]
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

  return { element: panel, update }
}
