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
