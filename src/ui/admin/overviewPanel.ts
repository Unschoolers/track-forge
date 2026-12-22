import { adminIcon } from './adminIcons'
import { adminStatus } from './adminComponents'
import { button, createUiSurface, element } from '@/ui/dom'

export interface AdminOverviewDestination {
  id: string
  label: string
  description?: string
  read?: () => Promise<HTMLElement>
}

export function createAdminOverviewPanel(
  destinations: readonly AdminOverviewDestination[],
  open: (id: string) => void,
): HTMLElement {
  const panel = createUiSurface('section', 'admin-insight-group', 'dense')
  panel.setAttribute('aria-labelledby', 'admin-overview-title')

  const title = element('h2', '', 'Operations')
  title.id = 'admin-overview-title'
  panel.append(title)

  const grid = element('div', 'admin-insight-grid')
  for (const destination of destinations) {
    const card = createUiSurface('article', 'admin-overview-card admin-insight', 'dense')
    card.append(button(destination.label, `admin-overview-${destination.id}`, () => open(destination.id), 'tf-menu-action'))
    if (destination.description) card.append(element('p', 'admin-muted', destination.description))
    if (destination.read) {
      const content = element('div', 'admin-insight-value', 'Loading…')
      content.setAttribute('role', 'status')
      card.append(content)
      void destination.read().then(result => content.replaceChildren(result)).catch(error => {
        content.replaceChildren(adminStatus('Unavailable', 'attention'), element('p', 'admin-muted', error instanceof Error ? error.message : 'Refresh to retry.'))
      })
    }
    grid.append(card)
  }
  panel.append(grid)
  return panel
}

export function queueResponse(queueMs: number | undefined) {
  return queueMs === undefined ? '—' : `${Math.round(queueMs)} ms`
}

function shortcut(id: string, label: string, open: (id: string) => void) {
  const control = button(label, `admin-overview-${id}`, () => open(id), 'tf-menu-action admin-shortcut')
  control.dataset.tool = id
  control.replaceChildren(adminIcon(id), element('span', '', label), adminIcon('next'))
  return control
}

export function reportShortcut(queue: { needsReview: number; total: number }, open: (id: string) => void) {
  const count = queue.needsReview
  const label = count ? `${count} report${count === 1 ? '' : 's'} to review` : 'No reports to review'
  const control = shortcut('moderation', label, open)
  control.toggleAttribute('data-attention', count > 0)
  control.querySelector('span')?.append(element('small', '', `${queue.total} pending · Open moderation`))
  return control
}

export function overviewTools(open: (id: string) => void) {
  const tools = createUiSurface('section', 'admin-home-tools')
  tools.setAttribute('aria-label', 'Quick actions')
  tools.append(shortcut('players', 'Find a player', open), shortcut('races', 'Inspect a race', open),
    shortcut('market', 'Browse tracks', open), shortcut('announcements', 'Manage notifications', open),
    shortcut('content', 'Content Studio', open), shortcut('seasons', 'Season Studio', open),
    shortcut('shop', 'Shop Studio', open))
  return tools
}
