import { button, createUiSurface, element } from '@/ui/dom'
import { adminMetric, adminStatus } from './adminComponents'
import { decodeActivity } from './analyticsPanel'
import { decodeCupSummary } from './cupDraftPanel'
import { overviewRecent } from './overviewRecent'
import './overviewInsights.css'

type OverviewRequest = (route: 'analytics' | 'health' | 'cup-drafts' | 'market' | 'inbox', body?: Record<string, unknown>) => Promise<unknown>

function insight(title: string, action: string, open: () => void, read: () => Promise<HTMLElement>) {
  const card = createUiSurface('article', 'admin-insight', 'dense')
  const link = button(title, 'admin-overview-' + action, open, 'tf-menu-action')
  const content = element('div', 'admin-insight-value', 'Loading…')
  content.setAttribute('role', 'status')
  card.append(link, content)
  void read().then(result => content.replaceChildren(result)).catch(error => {
    content.replaceChildren(adminStatus('Unavailable', 'attention'), element('p', 'admin-muted', error instanceof Error ? error.message : 'Refresh to retry.'))
  })
  return card
}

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
  const metrics = element('div', 'admin-insight-grid')
  metrics.append(
    insight('Player activity', 'analytics', () => open('analytics'), async () => {
      const data = decodeActivity(await request('analytics'))
      const result = element('div')
      const counts = element('div', 'admin-activity-counts')
      counts.append(...data.windows.map(row => adminMetric(row.days + ' days', row.count)))
      result.append(counts, element('p', 'admin-muted', 'Estimated active players'))
      return result
    }),
    insight('Service health', 'health', () => open('health'), async () => {
      const start = performance.now()
      const data = await request('health')
      if (!data || typeof data !== 'object' || !('status' in data) || data.status !== 'ok' ||
        !('checkedAt' in data) || typeof data.checkedAt !== 'number' || !Number.isFinite(data.checkedAt)) throw new Error('Invalid health response.')
      const result = element('div')
      result.append(adminStatus('API reachable', 'healthy'), element('p', 'admin-muted',
        Math.round(performance.now() - start) + ' ms · ' + new Date(data.checkedAt).toLocaleTimeString()))
      return result
    }),
    insight('Next private draft', 'draft', () => open('cups'), async () => upcomingDraft(await request('cup-drafts'), Date.now())),
  )
  panel.append(metrics, overviewRecent(request, open))
  return panel
}
