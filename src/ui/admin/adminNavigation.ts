import { button, createUiSurface, element } from '@/ui/dom'
import './adminNavigation.css'
import { adminIcon } from './adminIcons'

export interface AdminNavigationDestination {
  readonly id: string
  readonly label: string
  readonly action: string
}

const groups = [
  { label: 'Operations', ids: ['overview', 'players', 'races', 'health', 'analytics', 'migrations'] },
  { label: 'Community', ids: ['moderation', 'market', 'announcements'] },
  { label: 'Studio', ids: ['lab', 'cups'] },
] as const

const dockIds = ['overview', 'players', 'moderation'] as const

function createNavigationGroup(
  label: string,
  destinations: readonly AdminNavigationDestination[],
  addDestination: (parent: HTMLElement, destination: AdminNavigationDestination) => HTMLButtonElement,
): HTMLElement {
  const section = createUiSurface('section', 'admin-nav-group', 'dense')
  section.setAttribute('aria-label', label)
  section.append(element('h2', 'admin-nav-group-title', label))
  const list = createUiSurface('ul', 'admin-nav-list', 'dense')
  for (const destination of destinations) {
    const item = element('li')
    addDestination(item, destination)
    list.append(item)
  }
  section.append(list)
  return section
}

export function createAdminNavigation(
  destinations: readonly AdminNavigationDestination[],
  open: (id: string) => void,
): { element: HTMLElement; select(id: string): void } {
  const nav = createUiSurface('nav', 'admin-nav-shell')
  nav.setAttribute('aria-label', 'Admin navigation')
  const desktop = element('div', 'admin-nav-rail')
  const mobile = element('div', 'admin-nav-mobile')
  const mobilePanel = createUiSurface('div', 'admin-nav-mobile-panel', 'dense')
  const more = button('More', 'admin-nav-more', () => setExpanded(mobilePanel.hidden === true), 'tf-menu-action admin-nav-more')
  more.prepend(adminIcon('more'))
  more.setAttribute('aria-expanded', 'false')
  more.setAttribute('aria-controls', 'admin-nav-more-panel')
  mobilePanel.id = 'admin-nav-more-panel'
  mobilePanel.hidden = true
  const controls = new Map<string, HTMLButtonElement[]>()
  const destinationById = new Map(destinations.map(destination => [destination.id, destination]))

  function addDestination(parent: HTMLElement, destination: AdminNavigationDestination, compact = false): HTMLButtonElement {
    const control = button(destination.label, destination.action, () => openDestination(destination.id), `tf-menu-action admin-nav-link${compact ? ' admin-nav-dock-link' : ''}`)
    control.prepend(adminIcon(destination.id))
    control.dataset.destinationId = destination.id
    const matches = controls.get(destination.id) ?? []
    matches.push(control)
    controls.set(destination.id, matches)
    parent.append(control)
    return control
  }

  function setExpanded(expanded: boolean): void {
    mobilePanel.hidden = !expanded
    more.setAttribute('aria-expanded', String(expanded))
    if (expanded) mobilePanel.querySelector<HTMLButtonElement>('.admin-nav-link')?.focus()
    else if (mobilePanel.contains(document.activeElement)) more.focus()
  }

  function openDestination(id: string): void {
    if (!destinationById.has(id)) return
    select(id)
    setExpanded(false)
    open(id)
  }

  for (const group of groups) {
    const members = destinations.filter(destination => group.ids.some(id => id === destination.id))
    if (!members.length) continue
    desktop.append(createNavigationGroup(group.label, members, addDestination))
    mobilePanel.append(createNavigationGroup(group.label, members, addDestination))
  }

  for (const id of dockIds) {
    const destination = destinationById.get(id)
    if (destination) addDestination(mobile, destination, true)
  }
  mobile.append(more)
  mobile.append(mobilePanel)
  nav.append(desktop, mobile)
  nav.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || mobilePanel.hidden) return
    event.preventDefault()
    event.stopPropagation()
    setExpanded(false)
  })

  function select(id: string): void {
    for (const [destinationId, destinationControls] of controls) {
      for (const control of destinationControls) {
        if (destinationId === id) control.setAttribute('aria-current', 'page')
        else control.removeAttribute('aria-current')
      }
    }
    more.toggleAttribute('data-current', !dockIds.includes(id as typeof dockIds[number]) && destinationById.has(id))
  }

  return { element: nav, select }
}
