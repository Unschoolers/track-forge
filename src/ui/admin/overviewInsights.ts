import { createAdminOverviewPanel } from './overviewPanel'
import { element } from '@/ui/dom'
import { adminMetric, adminStatus } from './adminComponents'
import { decodeActivity } from './analyticsPanel'
import { decodeCupSummary } from './cupDraftPanel'
import { overviewRecent } from './overviewRecent'
import './overviewInsights.css'

type OverviewRequest = (route: 'analytics' | 'health' | 'cup-drafts' | 'market' | 'inbox', body?: Record<string, unknown>) => Promise<unknown>

function upcomingDraft(value: unknown, now: number) {
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items)) throw new Error('Invalid draft list.')
  const today = new Date(now).toISOString().slice(0, 10)
  const next = value.items.map(decodeCupSummary).filter(row => row.definition.date >= today)
    .sort((a, b) => a.definition.date.localeCompare(b.definition.date))[0]
  if (!next) return element('p', 'admin-muted', 'No upcoming private draft.')
  const result = element('div')
  result.append(element('strong', '', next.definition.title), element('p', 'admin-muted', next.definition.date + ' UTC · 3 tracks validated'),
    adminStatus('Practice unverified', 'attention'))
  return result
}

export function overviewInsights(request: OverviewRequest, open: (id: string) => void) {
  const panel = element('div', 'admin-insights')
  const metrics = createAdminOverviewPanel([
    { label: 'Player activity', id: 'analytics', read: async () => {
      const data = decodeActivity(await request('analytics'))
      const result = element('div')
      const counts = element('div', 'admin-activity-counts')
      counts.append(...data.windows.map(row => adminMetric(row.days + ' days', row.count)))
      result.append(counts, element('p', 'admin-muted', 'Estimated active players'))
      return result
    } },
    { label: 'Service health', id: 'health', read: async () => {
      const start = performance.now()
      const data = await request('health')
      if (!data || typeof data !== 'object' || !('status' in data) || data.status !== 'ok' ||
        !('checkedAt' in data) || typeof data.checkedAt !== 'number' || !Number.isFinite(data.checkedAt)) throw new Error('Invalid health response.')
      const result = element('div')
      result.append(adminStatus('API reachable', 'healthy'), element('p', 'admin-muted',
        Math.round(performance.now() - start) + ' ms · ' + new Date(data.checkedAt).toLocaleTimeString()))
      return result
    } },
    { label: 'Next private draft', id: 'draft', read: async () => upcomingDraft(await request('cup-drafts'), Date.now()) },
  ], id => open(id === 'draft' ? 'cups' : id))
  panel.append(metrics, overviewRecent(request, open))
  return panel
}
