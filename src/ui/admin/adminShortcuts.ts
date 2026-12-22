import { adminIcon } from './adminIcons'
import { button, createUiSurface, element } from '@/ui/dom'

const actions = [
  { destination: 'players', id: 'find-player', label: 'Find a player' },
  { destination: 'races', id: 'inspect-race', label: 'Inspect a race' },
  { destination: 'cups', id: 'cup-schedule', label: 'View Cup schedule' },
  { destination: 'cups', id: 'cup-create', label: 'Create a private Cup' },
  { destination: 'cups', id: 'cup-drafts', label: 'View saved drafts' },
  { destination: 'moderation', id: 'review-reports', label: 'Review reports' },
  { destination: 'market', id: 'market-search', label: 'Search tracks' },
  { destination: 'announcements', id: 'notifications', label: 'Manage notifications' },
  { destination: 'content', id: 'content', label: 'Open Content Studio' },
  { destination: 'seasons', id: 'seasons', label: 'Open Season Studio' },
  { destination: 'shop', id: 'shop', label: 'Open Shop Studio' },
  { destination: 'health', id: 'health', label: 'Inspect health' },
  { destination: 'analytics', id: 'activity', label: 'View analytics' },
  { destination: 'migrations', id: 'migrations', label: 'View migrations' },
] as const

export function shortcutDestination(id: string) {
  return actions.find(item => item.id === id)?.destination
}

export function createAdminShortcuts(run: (action: string) => void, destinations: readonly string[]) {
  const dialog = element('dialog', 'admin-shortcuts-dialog')
  const surface = createUiSurface('div', 'admin-shortcuts-content', 'dense')
  dialog.setAttribute('aria-labelledby', 'admin-shortcuts-title')
  const title = element('h2', '', 'Quick actions')
  title.id = 'admin-shortcuts-title'
  const list = element('div', 'admin-shortcuts-list')
  const close = button('Close', 'admin-shortcuts-close', () => dialog.close(), 'tf-menu-action')
  const heading = element('div', 'admin-shortcuts-heading')
  heading.append(title, close)
  surface.append(heading, list)
  dialog.append(surface)
  let returnFocus: HTMLElement | undefined
  dialog.addEventListener('close', () => { returnFocus?.focus(); returnFocus = undefined })
  // A long press can finish over the newly opened sheet. Only accept taps that started here.
  let pressedInside = false
  dialog.addEventListener('pointerdown', () => { pressedInside = true }, true)
  dialog.addEventListener('click', event => {
    if (event.detail > 0 && !pressedInside) {
      event.preventDefault()
      event.stopImmediatePropagation()
    } else if (event.target === dialog) dialog.close()
    pressedInside = false
  }, true)

  function show(destination: string | undefined, trigger: HTMLElement) {
    if (dialog.open) return
    const available = actions.filter(action => destinations.includes(action.destination) && (!destination || action.destination === destination))
    if (!available.length) return
    pressedInside = false
    returnFocus = trigger
    title.textContent = destination === 'cups' ? 'Cup Studio shortcuts' : 'Quick actions'
    list.replaceChildren(...available.map(action => {
      const control = button(action.label, `admin-shortcut-${action.id}`, () => {
        returnFocus = undefined
        dialog.close()
        run(action.id)
      }, 'tf-menu-action')
      control.prepend(adminIcon(action.destination))
      return control
    }))
    dialog.showModal()
    close.focus()
    dialog.scrollTop = 0
  }
  return { element: dialog, show }
}

const HOLD_MS = 550
const MOVE_PX = 10

/** Touch and pen holds open shortcuts. Scrolling and movement cancel the timer. */
export function attachShortcutHold(control: HTMLButtonElement, show: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined
  let origin: { x: number; y: number } | undefined
  let held = false
  function cancel() {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    origin = undefined
    document.removeEventListener('scroll', cancel, true)
  }
  control.addEventListener('pointerdown', event => {
    cancel()
    held = false
    if (event.pointerType === 'mouse' || !event.isPrimary || event.button !== 0) return
    document.addEventListener('scroll', cancel, true)
    origin = { x: event.clientX, y: event.clientY }
    timer = setTimeout(() => {
      held = true
      cancel()
      show()
    }, HOLD_MS)
  })
  control.addEventListener('pointermove', event => {
    if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > MOVE_PX) cancel()
  })
  for (const type of ['pointerup', 'pointercancel', 'pointerleave'] as const) control.addEventListener(type, cancel)
  control.addEventListener('contextmenu', event => { if (origin || held) event.preventDefault() })
  control.addEventListener('click', event => {
    if (!held || !event.detail) return
    held = false
    event.preventDefault()
    event.stopImmediatePropagation()
  }, true)
}
