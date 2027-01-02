import { adminIcon } from './adminIcons'
import { button, createUiSurface, element } from '@/ui/dom'

const actions = [
  { destination: 'players', id: 'find-player', label: 'Find a player' },
  { destination: 'calendar', id: 'calendar', label: 'View event calendar' },
  { destination: 'history', id: 'history', label: 'Search action history' },
  { destination: 'arcade', id: 'arcade', label: 'Plan Arcade rotations' },
  { destination: 'analytics', id: 'payments', label: 'Check payments' },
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

const pinKey = 'wheeligans:admin:shortcuts'
const maxPins = 4
type Action = typeof actions[number]

function readPins(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(pinKey) ?? '[]')
    if (Array.isArray(value)) return [...new Set(value.filter(id => typeof id === 'string' && shortcutDestination(id)))].slice(0, maxPins)
  } catch { return [] }
  return []
}

export function homeActions() {
  const defaults = ['find-player', 'calendar', 'market-search', 'notifications']
  const ids = [...new Set([...readPins(), ...defaults])].slice(0, maxPins)
  return ids.flatMap(id => actions.filter(item => item.id === id))
}

function pinButton(action: Action, feedback: HTMLElement, changed?: () => void) {
  const control = button('', `admin-pin-${action.id}`, () => {
    const pins = readPins()
    const pinned = pins.includes(action.id)
    if (!pinned && pins.length >= maxPins) {
      feedback.textContent = 'Four pins saved. Unpin one to add another.'
      return
    }
    try {
      localStorage.setItem(pinKey, JSON.stringify(pinned ? pins.filter(id => id !== action.id) : [...pins, action.id]))
      update()
      feedback.textContent = pinned ? 'Removed from pins.' : 'Pinned on Home.'
      changed?.()
    } catch { feedback.textContent = 'Browser storage is unavailable.' }
  }, 'tf-menu-action admin-pin')
  function update() {
    const pinned = readPins().includes(action.id)
    control.setAttribute('aria-pressed', String(pinned))
    control.setAttribute('aria-label', `${pinned ? 'Unpin' : 'Pin'} ${action.label}`)
  }
  control.append(adminIcon('pin'))
  update()
  return control
}

export function createAdminShortcuts(run: (action: string) => void, destinations: readonly string[], changed?: () => void) {
  const dialog = element('dialog', 'admin-shortcuts-dialog')
  const surface = createUiSurface('div', 'admin-shortcuts-content', 'dense')
  dialog.setAttribute('aria-labelledby', 'admin-shortcuts-title')
  const title = element('h2', '', 'Quick actions')
  title.id = 'admin-shortcuts-title'
  const list = element('div', 'admin-shortcuts-list')
  const close = button('Close', 'admin-shortcuts-close', () => dialog.close(), 'tf-menu-action')
  const heading = element('div', 'admin-shortcuts-heading')
  heading.append(title, close)
  const search = element('input', 'admin-announcement-input')
  search.type = 'search'
  search.placeholder = 'Find an action'
  search.setAttribute('aria-label', 'Find an action')
  const feedback = element('small', 'admin-muted')
  feedback.setAttribute('role', 'status')
  let available: readonly Action[] = []
  search.addEventListener('input', render)
  surface.append(heading, search, feedback, list)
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
    available = actions.filter(action => destinations.includes(action.destination) && (!destination || action.destination === destination))
    if (!available.length) return
    pressedInside = false
    returnFocus = trigger
    title.textContent = destination === 'cups' ? 'Cup Studio shortcuts' : 'Quick actions'
    search.value = ''
    search.hidden = destination !== undefined
    render()
    dialog.showModal()
    if (search.hidden) close.focus()
    else search.focus()
    list.scrollTop = 0
  }
  function render() {
    const query = search.value.toLowerCase().trim()
    const matches = available.filter(item => `${item.label} ${item.destination}`.toLowerCase().includes(query))
    feedback.textContent = matches.length ? 'Pin up to four actions on Home.' : 'No matching actions.'
    list.replaceChildren(...matches.map(action => {
      const row = element('div', 'admin-shortcut-row')
      const control = button(action.label, `admin-shortcut-${action.id}`, () => {
        returnFocus = undefined
        dialog.close()
        run(action.id)
      }, 'tf-menu-action')
      control.prepend(adminIcon(action.destination))
      row.append(control, pinButton(action, feedback, changed))
      return row
    }))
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
