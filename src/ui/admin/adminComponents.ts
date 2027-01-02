import { animateAdminCount } from './adminFeedback'
import { createUiSurface, element } from '@/ui/dom'

export function adminMetric(label: string, value: string | number) {
  const metric = createUiSurface('div', 'admin-metric', 'dense')
  const number = element('strong', '', String(value))
  metric.append(number, element('span', 'admin-muted', label))
  if (typeof value === 'number') animateAdminCount(number, value)
  return metric
}

export function adminStatus(text: string, tone: 'neutral' | 'attention' | 'critical' | 'healthy') {
  const badge = element('span', 'admin-badge', text)
  badge.dataset.tone = tone
  return badge
}

export function adminField(label: string, control: HTMLElement): HTMLLabelElement {
  const field = element('label', 'admin-announcement-field', label)
  field.append(control)
  return field
}

export function fieldWithError<T extends HTMLElement>(prefix: string, errors: Map<T, HTMLElement>) {
  return (label: string, control: T) => {
    const field = adminField(label, control)
    const error = element('span', 'admin-announcement-field-error')
    error.id = `${prefix}-${errors.size}-error`
    error.hidden = true
    control.setAttribute('aria-describedby', error.id)
    errors.set(control, error)
    field.append(error)
    return field
  }
}
