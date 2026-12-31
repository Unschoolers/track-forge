import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

interface RowOptions {
  readonly label: string
  readonly min: number
  readonly max: number
  readonly slider: boolean
}

export function createTuningRow<T extends string>(attribute: T, onChange: (attribute: T, delta: number) => void,
  options: RowOptions) {
  const { min, max } = options
  const row = element('div', 'garage-stat-row')
  const heading = element('span', 'garage-stat-heading')
  const label = element('span', 'garage-stat-label', options.label)
  const delta = element('span', 'garage-stat-delta')
  delta.setAttribute('aria-hidden', 'true')
  heading.append(label, delta)
  const value = element('strong', 'garage-stat-value')
  const detail = element('p', 'garage-tune-detail')
  const meter = element('span', 'garage-stat-meter')
  meter.setAttribute('aria-hidden', 'true')
  const slider = options.slider ? element('input', 'garage-stat-slider') : undefined
  if (slider) {
    slider.type = 'range'
    slider.min = String(min)
    slider.max = String(max)
    slider.setAttribute('aria-label', options.label)
    slider.addEventListener('input', () => {
      const current = Number(value.textContent)
      const target = Math.min(slider.valueAsNumber, Number(slider.dataset.limit))
      slider.valueAsNumber = target
      if (target !== current) onChange(attribute, target - current)
    })
  }
  const segments = Array.from({ length: max }, () => element('span'))
  meter.append(...segments)
  const minus = createMenuAction('−', `garage-minus-${attribute}`, () => onChange(attribute, -1))
  const plus = createMenuAction('+', `garage-plus-${attribute}`, () => onChange(attribute, 1))
  minus.setAttribute('aria-label', `Decrease ${options.label}`)
  plus.setAttribute('aria-label', `Increase ${options.label}`)
  if (slider) {
    const track = element('div', 'garage-stat-track')
    track.append(slider, heading, meter)
    const stepper = createUiSurface('div', 'garage-stat-stepper')
    stepper.append(minus, value, plus)
    row.append(track, stepper)
  } else row.append(heading, meter, minus, value, plus)
  return { options, row, attribute, minus, plus, value, detail, delta, segments, slider }
}

export function updateTuningPoints(controls: ReturnType<typeof createTuningRow>, points: number, saved: number,
  factory: number, available: number): void {
  const { options, delta, slider, value, minus, plus, segments } = controls
  const difference = points - saved
  delta.hidden = difference === 0
  delta.textContent = delta.hidden ? '' : `${difference > 0 ? '+' : '−'}${Math.abs(difference)}`
  if (slider) {
    slider.valueAsNumber = points
    slider.dataset.limit = String(points + available)
  }
  value.textContent = String(points)
  value.setAttribute('aria-label', `${options.label}: ${points} of ${options.max}, saved ${saved}, factory ${factory}`)
  minus.disabled = points <= options.min
  plus.disabled = points >= options.max || available <= 0
  for (const [index, segment] of segments.entries()) {
    segment.classList.toggle('filled', index < points && index < factory)
    segment.classList.toggle('added', index >= factory && index < points)
    segment.classList.toggle('removed', index >= points && index < factory)
  }
}
