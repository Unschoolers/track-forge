import { button, createUiSurface, element } from '@/ui/dom'
import './adminNavigation.css'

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
const iconPaths: Record<string, string> = {
  overview: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  players: '<circle cx="9" cy="8" r="3.25"/><path d="M3.5 20c.5-3.1 2.3-4.7 5.5-4.7s5 1.6 5.5 4.7M16 5.2a3.2 3.2 0 0 1 0 6.1M17 15.5c2.1.6 3.3 2 3.6 4.5"/>',
  races: '<path d="M5 20V4m0 1h14v10H5M5 10h14M12 5v10"/><path d="M5 5h7v5H5zm7 5h7v5h-7z" fill="currentColor" stroke="none"/>',
  migrations: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 4 16 4 16 0V5M4 12c0 4 16 4 16 0"/>',
  health: '<path d="M3 12h4l2-5 4 10 2.3-5H21"/>',
  analytics: '<path d="M4 19V5M4 19h17M7 15l4-4 3 2 6-7"/><circle cx="20" cy="6" r="1"/>',
  moderation: '<path d="M12 3 20 6v5c0 5-3.3 8.3-8 10-4.7-1.7-8-5-8-10V6l8-3Z"/><path d="m8.5 12 2.2 2.2 4.8-5"/>',
  market: '<path d="M4 8h16l-1.5 12h-13L4 8Z"/><path d="M8 8a4 4 0 0 1 8 0M8 12v.1M16 12v.1"/>',
  announcements: '<path d="M4 10v4h3l9 4V6l-9 4H4Z"/><path d="m7 14 1.5 5h3L10 15M19 9a4 4 0 0 1 0 6"/>',
  lab: '<path d="M9 3h6M10 3v6l-5.5 9.2A2 2 0 0 0 6.2 21h11.6a2 2 0 0 0 1.7-2.8L14 9V3M8 15h8"/><path d="m13 11 1 2 2 .3-1.5 1.5.4 2.2-1.9-1-1.9 1 .4-2.2L10 13.3l2-.3 1-2Z"/>',
  cups: '<path d="M7 4h10v4a5 5 0 0 1-10 0V4ZM7 6H4v2a4 4 0 0 0 4 4M17 6h3v2a4 4 0 0 1-4 4M12 13v5M8 21h8M9 18h6"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
}

function icon(id: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  const markup = iconPaths[id] ?? '<circle cx="12" cy="12" r="8"/><path d="M12 8v8M8 12h8"/>'
  const wrapper = document.createElementNS('http://www.w3.org/2000/svg', 'g')
  const parser = new DOMParser()
  const parsed = parser.parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${markup}</svg>`, 'image/svg+xml')
  for (const child of Array.from(parsed.documentElement.children)) wrapper.append(document.importNode(child, true))
  svg.append(wrapper)
  return svg
}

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
  more.prepend(icon('more'))
  more.setAttribute('aria-expanded', 'false')
  more.setAttribute('aria-controls', 'admin-nav-more-panel')
  mobilePanel.id = 'admin-nav-more-panel'
  mobilePanel.hidden = true
  const controls = new Map<string, HTMLButtonElement[]>()
  const destinationById = new Map(destinations.map(destination => [destination.id, destination]))

  function addDestination(parent: HTMLElement, destination: AdminNavigationDestination, compact = false): HTMLButtonElement {
    const control = button(destination.label, destination.action, () => openDestination(destination.id), `tf-menu-action admin-nav-link${compact ? ' admin-nav-dock-link' : ''}`)
    control.prepend(icon(destination.id))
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
