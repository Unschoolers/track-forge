import { adminMetric, adminStatus } from './adminComponents'
import { createUiSurface, element } from '@/ui/dom'

export async function measureApi(request: () => Promise<unknown>) {
  const start = performance.now()
  const data = await request()
  const roundTrip = Math.max(0, Math.round(performance.now() - start))
  if (!data || typeof data !== 'object' || !('status' in data) || data.status !== 'ok' ||
    !('checkedAt' in data) || typeof data.checkedAt !== 'number' || !Number.isFinite(new Date(data.checkedAt).getTime())) {
    throw new Error('Invalid health response.')
  }
  return { roundTrip, checkedAt: new Date(data.checkedAt) }
}

export function createHealthPanel(request: (body?: Record<string, unknown>) => Promise<unknown>, isCurrent: () => boolean, onCheck?: (state: 'reachable' | 'unavailable') => void): HTMLElement {
  const panel = createUiSurface('section', 'admin-health-panel admin-case', 'dense')
  const state = element('p', 'admin-health-state', 'Checking API…')
  state.setAttribute('role', 'status')
  const metrics = element('div', 'admin-health-metrics')
  metrics.append(adminMetric('Round trip', '—'), adminMetric('Last checked', '—'))
  panel.setAttribute('aria-label', 'API health')
  panel.append(element('h2', '', 'API connection'), state, metrics,
    element('p', 'admin-muted', 'Authenticated API round trip only. Storage dependencies are not checked.'))

  async function check(): Promise<void> {
    if (!isCurrent()) return
    try {
      const { roundTrip, checkedAt } = await measureApi(request)
      if (!isCurrent()) return
      onCheck?.('reachable')
      state.replaceChildren(adminStatus('API reachable', 'healthy'))
      metrics.replaceChildren(adminMetric('Round trip', `${roundTrip} ms`),
        adminMetric('Last checked', checkedAt.toLocaleString()))
    } catch (error) {
      if (!isCurrent()) return
      onCheck?.('unavailable')
      state.replaceChildren(adminStatus(error instanceof Error ? error.message : 'Health check failed.', 'critical'))
      metrics.replaceChildren(adminMetric('Round trip', '—'),
        adminMetric('Last checked', new Date().toLocaleString()))
    }
  }
  void check()
  return panel
}
