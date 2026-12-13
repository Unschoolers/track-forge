import { createUiSurface, element } from '@/ui/dom'

interface WindowCount { days: 7 | 30 | 90; count: number }
interface ActivityResponse { windows: WindowCount[]; caveat: string }
export function decodeActivity(value: unknown): ActivityResponse {
  if (!value || typeof value !== 'object') throw new Error('Invalid activity analytics response.')
  const row = value as Partial<ActivityResponse>
  if (!Array.isArray(row.windows) || typeof row.caveat !== 'string') throw new Error('Invalid activity analytics response.')
  const windows = row.windows.filter((item): item is WindowCount => !!item &&
    (item.days === 7 || item.days === 30 || item.days === 90) && Number.isSafeInteger(item.count) && item.count >= 0)
  if (windows.length !== 3 || new Set(windows.map(item => item.days)).size !== 3) throw new Error('Invalid activity analytics response.')
  return { windows: [7, 30, 90].map(days => windows.find(item => item.days === days)!), caveat: row.caveat }
}

export function createAnalyticsPanel(request: (body?: Record<string, unknown>) => Promise<unknown>, isCurrent: () => boolean): HTMLElement {
  const panel = createUiSurface('section', 'admin-case admin-analytics-panel', 'dense')
  panel.setAttribute('aria-label', 'Gameplay activity analytics')
  const status = element('p', 'admin-muted', 'Loading activity…')
  status.setAttribute('role', 'status')
  const metrics = element('div', 'admin-analytics-rows')
  metrics.setAttribute('aria-label', 'Estimated active players by rolling window')
  const caveat = element('p', 'admin-muted')
  panel.append(element('h2', '', 'Estimated active players'), status, metrics, caveat)
  void request().then(value => {
    if (!isCurrent()) return
    const result = decodeActivity(value)
    const scale = Math.max(1, ...result.windows.map(({ count }) => count))
    metrics.replaceChildren(...result.windows.map(({ days, count }) => {
      const row = element('div', 'admin-analytics-row')
      const label = element('span', 'admin-analytics-label', days + ' days')
      const track = element('div', 'admin-analytics-track')
      const bar = element('div', 'admin-analytics-bar')
      const percentage = count / scale * 100
      bar.style.setProperty('--activity-fill-percent', percentage + '%')
      bar.setAttribute('role', 'meter')
      bar.setAttribute('aria-label', 'Estimated active players over ' + days + ' days')
      bar.setAttribute('aria-valuemin', '0')
      bar.setAttribute('aria-valuemax', String(scale))
      bar.setAttribute('aria-valuenow', String(count))
      track.append(bar)
      const amount = element('strong', 'admin-analytics-value', String(count))
      row.append(label, track, amount)
      return row
    }))
    caveat.textContent = result.caveat
    status.textContent = 'Each period ends today. The same player can appear in all three.'
  }).catch(error => {
    if (!isCurrent()) return
    status.textContent = error instanceof Error ? error.message : 'Activity analytics unavailable.'
  })
  return panel
}
