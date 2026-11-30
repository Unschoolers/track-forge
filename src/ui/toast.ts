import { element } from '@/ui/dom'

export function createToast(message: string): HTMLElement {
  const toast = element('div', 'toast show', message)
  toast.setAttribute('role', 'status')
  toast.setAttribute('aria-live', 'polite')
  return toast
}

/** Reward announcements use the same notification material, with their own hierarchy. */
export function createQuestToast(count: number): HTMLElement {
  const toast = createToast('')
  toast.classList.add('toast--quest')
  toast.setAttribute('aria-atomic', 'true')
  const icon = element('span', 'toast-icon', '✦')
  icon.setAttribute('aria-hidden', 'true')
  const copy = element('div', 'toast-copy')
  copy.append(
    element('strong', 'toast-title', count === 1 ? 'Quest complete' : `${count} quests completed`),
    element('span', 'toast-detail', 'Spray paint ready to redeem'),
  )
  toast.append(icon, copy)
  return toast
}
