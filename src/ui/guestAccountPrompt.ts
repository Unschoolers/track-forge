import { createSecureAccountModal } from '@/ui/modals/secureAccountModal'

/** Owns a single nested prompt without changing the underlying navigation state. */
export class GuestAccountPrompt {
  private closeCurrent: (() => void) | undefined

  show(root: HTMLElement, link: () => Promise<void>): void {
    if (this.closeCurrent) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    const children = [...root.children].filter((child): child is HTMLElement => child instanceof HTMLElement)
    const inert = children.map(child => child.inert)
    for (const child of children) child.inert = true
    const close = () => {
      document.removeEventListener('keydown', onKey, true)
      modal.remove()
      children.forEach((child, index) => { child.inert = inert[index] ?? false })
      this.closeCurrent = undefined
      if (previous?.isConnected) previous.focus()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopImmediatePropagation(); close() }
    }
    const modal = createSecureAccountModal(async () => { await link(); close() }, close)
    this.closeCurrent = close
    root.append(modal)
    document.addEventListener('keydown', onKey, true)
    modal.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus()
  }

  close(): void { this.closeCurrent?.() }
}
