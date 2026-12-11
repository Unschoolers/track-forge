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
  const panel = element('section', 'admin-overview')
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
