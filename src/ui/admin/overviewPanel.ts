import { isWeeklyCupId, weeklyCup, weeklyCupId } from '@/domain/race/cupLeaderboard'
import { button, createUiSurface, element } from '@/ui/dom'

export interface AdminOverviewDestination {
  id: string
  label: string
  description: string
}

export function createAdminOverviewPanel(
  destinations: readonly AdminOverviewDestination[],
  open: (id: string) => void,
): HTMLElement {
  const panel = createUiSurface('section', 'admin-overview', 'dense')
  panel.setAttribute('aria-labelledby', 'admin-overview-title')
  panel.append(element('p', 'admin-kicker', 'WORKSPACE'))
  const title = element('h2', '', 'Your admin workspace')
  title.id = 'admin-overview-title'
  panel.append(title, element('p', 'admin-muted', 'Choose a workspace to review and manage Track Forge.'))

  const grid = element('div', 'admin-overview-grid')
  for (const destination of destinations) {
    const card = createUiSurface('article', 'admin-overview-card', 'dense')
    card.append(element('h3', '', destination.label), element('p', 'admin-muted', destination.description))
    card.append(button('Open ' + destination.label, 'admin-overview-' + destination.id, () => open(destination.id), 'tf-menu-action'))
    grid.append(card)
  }
  panel.append(grid)
  return panel
}

/** Reuse the actual moderation request so opening Overview adds no telemetry queries. */
export function overviewMetrics(now: number, queueMs: number | undefined) {
  const metrics = [{ label: 'Report queue response', value: queueMs === undefined ? '—' : Math.round(queueMs) + ' ms' }]
  const week = weeklyCupId(now)
  if (isWeeklyCupId(week)) {
    const cup = weeklyCup(week)
    metrics.push({ label: cup.title + ' · featured car', value: cup.car })
    const next = weeklyCupId(cup.endsAt)
    if (isWeeklyCupId(next)) {
      const upcoming = weeklyCup(next)
      metrics.push({ label: upcoming.title + ' · ' + new Date(cup.endsAt).toISOString().slice(0, 10) + ' UTC', value: upcoming.car })
    }
  }
  return metrics
}
