import { button, element } from '@/ui/dom'

export const TOAST_DURATION_MS = 10_000

function createToastAction(message: string, dismiss: () => void) {
  const toast = element('div', 'toast show')
  toast.setAttribute('role', 'status')
  toast.setAttribute('aria-live', 'polite')
  toast.setAttribute('aria-atomic', 'true')
  const action = button(message, 'dismiss-notification', dismiss, 'toast-dismiss')
  action.setAttribute('aria-label', `Dismiss notification: ${message}`)
  // Keep notification gestures away from gameplay pointer handlers.
  action.addEventListener('pointerdown', event => event.stopPropagation())
  action.addEventListener('pointerup', event => event.stopPropagation())
  action.addEventListener('click', event => event.stopPropagation())
  toast.append(action)
  return { toast, action }
}

export function createToast(message: string, dismiss: () => void): HTMLElement {
  return createToastAction(message, dismiss).toast
}

/** Reward announcements use the same notification material, with their own hierarchy. */
export function createQuestToast(count: number, dismiss: () => void): HTMLElement {
  const title = count === 1 ? 'Quest complete' : `${count} quests completed`
  const detail = 'Spray paint ready to redeem'
  const { toast, action } = createToastAction('', dismiss)
  toast.classList.add('toast--quest')
  action.setAttribute('aria-label', `Dismiss notification: ${title}. ${detail}`)
  const icon = element('span', 'toast-icon', '✦')
  icon.setAttribute('aria-hidden', 'true')
  const copy = element('span', 'toast-copy')
  copy.append(
    element('strong', 'toast-title', title),
    element('span', 'toast-detail', detail),
  )
  action.append(icon, copy)
  return toast
}

/** Owns timers independently of race time, including while the race is paused. */
export class ToastNotifications {
  readonly stack = element('div', 'toast-stack')
  private readonly timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>()

  show(message: string, prepend = false): HTMLElement {
    const toast = createToast(message, () => this.remove(toast))
    return this.mount(toast, prepend)
  }

  showQuest(count: number): HTMLElement {
    const toast = createQuestToast(count, () => this.remove(toast))
    return this.mount(toast, false)
  }

  remove(toast: HTMLElement | undefined): void {
    if (!toast) return
    const focused = toast.contains(document.activeElement)
    const timer = this.timers.get(toast)
    if (timer !== undefined) clearTimeout(timer)
    this.timers.delete(toast)
    toast.remove()
    if (focused) document.querySelector<HTMLElement>('[role="dialog"] button:not([disabled])')?.focus()
  }

  clear(): void {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
    this.stack.replaceChildren()
  }

  private mount(toast: HTMLElement, prepend: boolean): HTMLElement {
    if (prepend) this.stack.prepend(toast)
    else this.stack.append(toast)
    this.timers.set(toast, setTimeout(() => this.remove(toast), TOAST_DURATION_MS))
    return toast
  }
}
