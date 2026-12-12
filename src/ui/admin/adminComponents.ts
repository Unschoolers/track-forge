import { createUiSurface, element } from '@/ui/dom'

export function adminMetric(label: string, value: string | number) {
  const metric = createUiSurface('div', 'admin-metric', 'dense')
  metric.append(element('strong', '', String(value)), element('span', 'admin-muted', label))
  return metric
}

export function adminStatus(text: string, tone: 'neutral' | 'attention' | 'critical' | 'healthy') {
  const badge = element('span', 'admin-badge', text)
  badge.dataset.tone = tone
  return badge
}
