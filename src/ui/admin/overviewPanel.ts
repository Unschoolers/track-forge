import { homeActions } from './adminShortcuts'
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

const captions: Record<string, string> = {
  'find-player': 'Player', 'market-search': 'Tracks', 'inspect-race': 'Races', notifications: 'Notify',
  'cup-create': 'New Cup', 'cup-schedule': 'Cups', 'cup-drafts': 'Drafts', 'review-reports': 'Reports',
  calendar: 'Calendar', content: 'Content', history: 'History', seasons: 'Seasons', activity: 'Analytics',
  shop: 'Shop', arcade: 'Arcade', migrations: 'Migrations', health: 'Health', payments: 'Payments',
}

export function overviewTools(open: (id: string) => void, edit: (trigger: HTMLElement) => void) {
  const tools = createUiSurface('section', 'admin-home-tools', 'dense')
  tools.setAttribute('aria-label', 'Quick actions')
  const heading = element('div', 'admin-shortcuts-heading')
  const all = button('All actions', 'admin-all-actions', () => edit(all), 'tf-menu-action')
  all.append(adminIcon('next'))
  heading.append(element('h2', '', 'Shortcuts'), all)
  const tasks = createUiSurface('div', 'admin-tool-grid')
  for (const action of homeActions()) {
    const control = button('', `admin-overview-${action.id}`, () => open(action.id), 'tf-menu-action admin-shortcut')
    control.dataset.tool = action.destination
    control.setAttribute('aria-label', action.label)
    control.append(adminIcon(action.destination), element('span', '', captions[action.id] ?? action.label))
    tasks.append(control)
  }
  tools.append(heading, tasks)
  return tools
}
