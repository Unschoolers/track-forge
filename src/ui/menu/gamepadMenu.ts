import { clamp } from '@/domain/geometry/math'
import { focusable } from '@/ui/dialogController'
import { element } from '@/ui/dom'

export class BindingPress extends Event {
  static readonly type = 'binding-press'
  constructor(readonly index: number) {
    super(BindingPress.type, { bubbles: true, cancelable: true })
  }
}

const DEAD_ZONE = 0.2
const RADIUS = 21
const DPAD_UP = 12
const DPAD_DOWN = 13
const DPAD_LEFT = 14
const DPAD_RIGHT = 15
const CENTER = 0.5
const MIN_POINTER_SPEED = 0.7
const CROSS_SCREEN_MS = 1200

function axis(value = 0): number {
  if (!Number.isFinite(value) || Math.abs(value) <= DEAD_ZONE) return 0
  const strength = (Math.min(Math.abs(value), 1) - DEAD_ZONE) / (1 - DEAD_ZONE)
  return Math.sign(value) * strength * strength
}

function available(control: HTMLElement): boolean {
  return !control.closest('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]') &&
    !control.matches(':disabled') && (control.checkVisibility?.({ visibilityProperty: true }) ?? true)
}

function activeMenu(root: HTMLElement): HTMLElement {
  const title = document.querySelector<HTMLElement>('#title-screen:not([inert])')
  if (title) return title
  const dialogs = root.querySelectorAll<HTMLElement>('[role="dialog"], [data-navigation-screen], .paint-reward-reveal')
  return [...dialogs].filter(available).at(-1) ?? root
}

function focus(control: HTMLElement) {
  control.focus({ preventScroll: true, focusVisible: true })
  control.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}

function adjust(control: HTMLElement, forward: boolean): boolean {
  if (control instanceof HTMLInputElement && control.type === 'range') {
    if (forward) control.stepUp()
    else control.stepDown()
    control.dispatchEvent(new Event('input', { bubbles: true }))
    control.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  }
  if (control instanceof HTMLSelectElement) {
    control.selectedIndex = clamp(control.selectedIndex + (forward ? 1 : -1), 0, control.options.length - 1)
    control.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  }
  return !control.dispatchEvent(new KeyboardEvent('keydown', {
    key: forward ? 'ArrowRight' : 'ArrowLeft', cancelable: true, bubbles: true,
  }))
}

function navigate(scope: HTMLElement, index: number, current: HTMLElement | undefined) {
  const forward = index === DPAD_DOWN || index === DPAD_RIGHT
  if (index >= DPAD_LEFT && current && adjust(current, forward)) return
  const targets = focusable(scope).filter(control => control.tabIndex >= 0 && available(control))
  const position = current ? targets.indexOf(current) : -1
  const start = forward ? 0 : targets.length - 1
  const next = position < 0 ? start : (position + (forward ? 1 : -1) + targets.length) % targets.length
  const target = targets[next]
  if (target) focus(target)
}

function scrollMenu(scope: HTMLElement, hit: Element | null, offset: number) {
  for (let node = hit; node && scope.contains(node); node = node.parentElement) {
    if (node.scrollHeight <= node.clientHeight || !/auto|scroll/.test(getComputedStyle(node).overflowY)) continue
    node.scrollTop += offset
    return
  }
  const body = scope.querySelector<HTMLElement>('.modal-body, .release-notes-scroll')
  if (body) body.scrollTop += offset
}

function pointTarget(scope: HTMLElement, hit: Element | null): HTMLElement | undefined {
  const target = hit?.closest<HTMLElement>('button, input, select, textarea, summary, a[href], label, [role="button"], [tabindex]')
  if (target && scope.contains(target) && available(target)) return target
  return undefined
}

function focusedControl(scope: HTMLElement) {
  const active = document.activeElement
  return active instanceof HTMLElement && scope.contains(active) && available(active) ? active : undefined
}

function menuAction(scope: HTMLElement, index: number, target: HTMLElement | undefined, back: () => void) {
  const current = focusedControl(scope)
  if (current && !current.dispatchEvent(new BindingPress(index))) return
  if (index >= DPAD_UP) navigate(scope, index, current)
  else if (index === 0 && target) {
    target.focus({ preventScroll: true })
    target.click()
  } else if (index === 1 && scope.id !== 'title-screen') {
    const backKey = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    if ((current ?? scope).dispatchEvent(backKey)) back()
  }
}

/** The ring is purely a pointer. Hit tests and focus stay within the active menu. */
export function createGamepadMenu(root: HTMLElement, back: () => void) {
  const cursor = element('span', 'gamepad-cursor')
  cursor.setAttribute('aria-hidden', 'true')
  let x = window.innerWidth * CENTER
  let y = window.innerHeight * CENTER
  const hide = () => cursor.remove()
  const move = (dx: number, dy: number, elapsed: number) => {
    const speed = Math.max(MIN_POINTER_SPEED, Math.max(window.innerWidth, window.innerHeight) / CROSS_SCREEN_MS) * elapsed
    x = clamp(x + dx * speed, 0, window.innerWidth - 1)
    y = clamp(y + dy * speed, 0, window.innerHeight - 1)
    cursor.style.transform = `translate3d(${x - RADIUS}px,${y - RADIUS}px,0)`
    if (!cursor.isConnected) document.body.append(cursor)
  }
  function sample(axes: readonly number[], pressed: number | undefined, elapsed: number) {
    const dx = axis(axes[0]), dy = axis(axes[1]), scroll = axis(axes[3])
    if (dx || dy) move(dx, dy, elapsed)
    if (pressed === undefined && !scroll) return
    const scope = activeMenu(root)
    const hit = cursor.isConnected ? document.elementFromPoint(x, y) : document.activeElement
    if (scroll) scrollMenu(scope, hit, scroll * elapsed)
    if (pressed === undefined) return
    const target = pointTarget(scope, hit)
    if (pressed >= DPAD_UP || pressed === 1) hide()
    menuAction(scope, pressed, target, back)
  }
  document.addEventListener('pointermove', hide)
  document.addEventListener('pointerdown', hide)
  document.addEventListener('keydown', hide)
  return { hide, sample, destroy() {
    hide()
    document.removeEventListener('pointermove', hide)
    document.removeEventListener('pointerdown', hide)
    document.removeEventListener('keydown', hide)
  } }
}
