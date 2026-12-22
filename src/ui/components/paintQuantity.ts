import { button, element } from '@/ui/dom'

interface PaintQuantityOptions {
  readonly action: string
  readonly label: string
  readonly min: number
  readonly max: number
  readonly value: number
  readonly stepLabel: string
  readonly maxLabel?: string
  readonly format: (value: number) => string
  readonly change: (value: number) => void
}

/** Keep the live range and step buttons mounted while summaries recalculate. */
export function createPaintQuantity(options: PaintQuantityOptions): HTMLElement {
  const { action, label, min, max, stepLabel, change, format } = options
  const controls = element('div', 'paint-convert-controls')
  const slider = element('input')
  slider.type = 'range'
  slider.min = String(min)
  slider.max = String(max)
  slider.setAttribute('aria-label', label)
  const less = button('−', `${action}-decrease`, () => update(slider.valueAsNumber - 1), 'button')
  const more = button('+', `${action}-increase`, () => update(slider.valueAsNumber + 1), 'button')
  const maximum = button('Max', `${action}-max`, () => update(max), 'button')
  less.setAttribute('aria-label', `Spend ${stepLabel} fewer cans`)
  more.setAttribute('aria-label', `Spend ${stepLabel} more cans`)
  if (options.maxLabel) maximum.setAttribute('aria-label', options.maxLabel)
  controls.append(less, slider, more, maximum)

  function update(value: number) {
    slider.value = String(Math.min(max, Math.max(min, value)))
    const selected = slider.valueAsNumber
    slider.setAttribute('aria-valuetext', format(selected))
    less.disabled = selected <= min
    more.disabled = maximum.disabled = selected >= max
    change(selected)
  }

  slider.addEventListener('input', () => update(slider.valueAsNumber))
  update(options.value)
  return controls
}
