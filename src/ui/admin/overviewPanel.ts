import { titleArtworkByCar } from '@/ui/components/titlePresentation'
import { isCarId } from '@/domain/carId'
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

  const title = element('h2', '', 'Quick actions')
  title.id = 'admin-overview-title'
  panel.append(title)

  const grid = element('div', 'admin-overview-grid')
  for (const destination of destinations) {
    const card = createUiSurface('article', 'admin-overview-card', 'dense')
    card.append(element('p', 'admin-muted', destination.description))
    card.append(button(destination.label, 'admin-overview-' + destination.id, () => open(destination.id), 'tf-menu-action'))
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
    metrics.push({ label: cup.title, value: cup.car })
    const next = weeklyCupId(cup.endsAt)
    if (isWeeklyCupId(next)) {
      const upcoming = weeklyCup(next)
      metrics.push({ label: upcoming.title + ' · ' + new Date(cup.endsAt).toISOString().slice(0, 10) + ' UTC', value: upcoming.car })
    }
  }
  return metrics
}

export function cupSpotlight(metrics: ReturnType<typeof overviewMetrics>, open: () => void) {
  const [, current, next] = metrics
  if (!current || !isCarId(current.value)) return
  const panel = createUiSurface('section', 'admin-cup-spotlight', 'artwork')
  const image = element('img')
  image.alt = ''
  image.src = titleArtworkByCar[current.value]
  const copy = element('div')
  copy.append(element('p', 'admin-kicker', 'CURRENT CUP'),
    element('h2', '', current.label),
    element('p', 'admin-car', current.value + ' · Featured car'),
    button('Cup Studio', 'admin-overview-cups', open, 'tf-menu-action'))
  panel.append(image, copy)
  if (next) panel.append(element('p', 'admin-upcoming', 'Up next · ' + next.label + ' · ' + next.value))
  return panel
}
