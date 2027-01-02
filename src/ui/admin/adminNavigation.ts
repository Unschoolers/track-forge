import { button, createUiSurface, element } from '@/ui/dom'
import './adminNavigation.css'
import { attachShortcutHold, createAdminShortcuts } from './adminShortcuts'
import { adminIcon } from './adminIcons'

export interface AdminNavigationDestination {
  readonly id: string
  readonly label: string
  readonly action: string
}

const groups = [
  { label: 'Home', ids: ['overview'] },
  { label: 'Players', ids: ['players', 'races', 'moderation'] },
  { label: 'Live events', ids: ['calendar', 'cups', 'seasons', 'arcade', 'shop', 'announcements'] },
  { label: 'Content', ids: ['content', 'market'] },
  { label: 'Operations', ids: ['health', 'analytics', 'history', 'migrations'] },
] as const

const dockLabels = new Map([['overview', 'Home'], ['players', 'Players'], ['moderation', 'Reports']])

function createNavigationGroup(
  label: string,
  destinations: readonly AdminNavigationDestination[],
  addDestination: (parent: HTMLElement, destination: AdminNavigationDestination) => HTMLButtonElement,
): HTMLElement {
  const section = createUiSurface('section', 'admin-nav-group', 'dense')
  section.setAttribute('aria-label', label)
  if (label !== 'Home') section.append(element('h2', 'admin-nav-group-title', label))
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
  quickAction?: (action: string) => void,
  onPins?: () => void,
): { element: HTMLElement; select(id: string): void; showShortcuts(trigger: HTMLElement): void } {
  const nav = createUiSurface('nav', 'admin-nav-shell')
  nav.setAttribute('aria-label', 'Admin navigation')
  const shortcuts = quickAction ? createAdminShortcuts(action => {
    setExpanded(false)
    quickAction(action)
  }, destinations.map(destination => destination.id), onPins) : undefined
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
    const label = compact ? dockLabels.get(destination.id) ?? destination.label : destination.label
    const control = button(label, destination.action, () => openDestination(destination.id), `tf-menu-action admin-nav-link${compact ? ' admin-nav-dock-link' : ''}`)
    control.prepend(adminIcon(destination.id))
    if (shortcuts) {
      attachShortcutHold(control, () => shortcuts.show(destination.id === 'overview' ? undefined : destination.id, control))
    }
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
    if (expanded) mobilePanel.querySelector<HTMLButtonElement>('button')?.focus()
    else if (mobilePanel.contains(document.activeElement)) more.focus()
  }

  function openDestination(id: string): void {
    if (!destinationById.has(id)) return
    if (!mobilePanel.hidden) setExpanded(false)
    select(id)
    open(id)
  }

  for (const group of groups) {
    const members = destinations.filter(destination => group.ids.some(id => id === destination.id))
    if (!members.length) continue
    desktop.append(createNavigationGroup(group.label, members, addDestination))
    const extra = members.filter(item => !dockLabels.has(item.id))
    if (extra.length) mobilePanel.append(createNavigationGroup(group.label, extra, addDestination))
  }

  for (const id of dockLabels.keys()) {
    const destination = destinationById.get(id)
    if (destination) addDestination(mobile, destination, true)
  }
  if (shortcuts) {
    appendQuickActions(shortcuts, desktop, mobilePanel, more, () => setExpanded(false))
    nav.append(shortcuts.element)
  }
  mobile.append(more)
  mobile.append(mobilePanel)
  nav.append(desktop, mobile)
  dismissMenu(nav, mobilePanel, () => setExpanded(false))

  function select(id: string): void {
    for (const [destinationId, destinationControls] of controls) {
      for (const control of destinationControls) {
        if (destinationId === id) control.setAttribute('aria-current', 'page')
        else control.removeAttribute('aria-current')
      }
    }
    more.toggleAttribute('data-current', !dockLabels.has(id) && destinationById.has(id))
  }

  return { element: nav, select, showShortcuts: trigger => shortcuts?.show(undefined, trigger) }
}

function dismissMenu(nav: HTMLElement, mobilePanel: HTMLElement, close: () => void) {
  nav.addEventListener('focusout', event => {
    if (!mobilePanel.hidden && event.relatedTarget instanceof Node && !nav.contains(event.relatedTarget)) close()
  })
  nav.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || mobilePanel.hidden || nav.querySelector('dialog[open]')) return
    event.preventDefault()
    event.stopPropagation()
    close()
  })
}

function appendQuickActions(shortcuts: ReturnType<typeof createAdminShortcuts>, desktop: HTMLElement,
  mobilePanel: HTMLElement, more: HTMLButtonElement, close: () => void) {
  const quick = button('Quick actions', 'admin-nav-quick-actions', () => {
    close()
    shortcuts.show(undefined, more)
  }, 'tf-menu-action admin-nav-quick-actions')
  quick.prepend(adminIcon('quick'))
  mobilePanel.prepend(quick)
  const desktopQuick = button('Quick actions', 'admin-nav-desktop-quick-actions',
    () => shortcuts.show(undefined, desktopQuick), 'tf-menu-action admin-nav-quick-actions')
  desktopQuick.prepend(adminIcon('quick'))
  desktop.prepend(desktopQuick)
}
