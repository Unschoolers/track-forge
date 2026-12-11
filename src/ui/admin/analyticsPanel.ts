import { createUiSurface, element } from '@/ui/dom'

interface WindowCount { days: 7 | 30 | 90; count: number }
interface ActivityResponse { windows: WindowCount[]; caveat: string }
function decode(value: unknown): ActivityResponse {
  if (!value || typeof value !== 'object') throw new Error('Invalid activity analytics response.')
  const row = value as Partial<ActivityResponse>
  if (!Array.isArray(row.windows) || typeof row.caveat !== 'string') throw new Error('Invalid activity analytics response.')
  const windows = row.windows.filter((item): item is WindowCount => !!item &&
    (item.days === 7 || item.days === 30 || item.days === 90) && Number.isSafeInteger(item.count) && item.count >= 0)
  if (windows.length !== 3 || new Set(windows.map(item => item.days)).size !== 3) throw new Error('Invalid activity analytics response.')
  return { windows: [7, 30, 90].map(days => windows.find(item => item.days === days)!), caveat: row.caveat }
}

export function createAnalyticsPanel(request: (body?: Record<string, unknown>) => Promise<unknown>, isCurrent: () => boolean): HTMLElement {
  const panel = createUiSurface('section', 'admin-case', 'dense')
  panel.setAttribute('aria-label', 'Gameplay activity analytics')
  const status = element('p', 'admin-muted', 'Loading activity…')
  status.setAttribute('role', 'status')
  const metrics = element('div', 'admin-analytics-metrics')
  const caveat = element('p', 'admin-muted')
  panel.append(element('h2', '', 'Player activity'), status, metrics, caveat)
  void request().then(value => {
    if (!isCurrent()) return
    const result = decode(value)
    metrics.replaceChildren(...result.windows.map(({ days, count }) => {
      const item = createUiSurface('article', 'admin-metric', 'dense')
      item.append(element('strong', '', String(count)), element('span', 'admin-muted', 'Active players · ' + days + ' days'))
      return item
    }))
    caveat.textContent = result.caveat
    status.textContent = 'Activity summary refreshed.'
  }).catch(error => {
    if (!isCurrent()) return
    status.textContent = error instanceof Error ? error.message : 'Activity analytics unavailable.'
  })
  return panel
}
