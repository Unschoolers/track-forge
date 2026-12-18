import { button, createUiSurface, element } from '@/ui/dom'
import './adminFeedback.css'

function reducedMotion(): boolean {
  return typeof window.matchMedia !== 'function' || window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

/** Call after mounting a new workspace. Repeated renders should not replay the transition. */
export function enterAdminWorkspace(workspace: HTMLElement): void {
  if (reducedMotion()) return
  workspace.classList.remove('admin-enter')
  void workspace.offsetWidth
  workspace.classList.add('admin-enter')
  workspace.addEventListener('animationend', () => workspace.classList.remove('admin-enter'), { once: true })
}

/** The accessible value stays constant while the visual counter settles. */
export function animateAdminCount(target: HTMLElement, value: number): void {
  if (!Number.isSafeInteger(value) || value < 1 || reducedMotion() || typeof requestAnimationFrame !== 'function') return
  const visual = element('span', 'admin-count-visual', String(value))
  const accessible = element('span', 'admin-count-accessible', String(value))
  visual.setAttribute('aria-hidden', 'true')
  target.replaceChildren(visual, accessible)
  let started: number | undefined
  function frame(now: number) {
    if (!target.isConnected || reducedMotion()) { visual.textContent = String(value); return }
    started ??= now
    const progress = Math.min(1, (now - started) / 360)
    visual.textContent = String(Math.round(value * (1 - (1 - progress) ** 3)))
    if (progress < 1) requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}

/** Show only after a confirmed action. Undo must perform a genuinely reversible action. */
export function adminSuccess(host: HTMLElement, message: string, undo?: () => void): () => void {
  host.querySelector(':scope > .admin-success')?.remove()
  const notice = createUiSurface('div', 'admin-success', 'dense')
  const mark = element('span', 'admin-success-mark', '✓')
  mark.setAttribute('aria-hidden', 'true')
  const copy = element('span', 'admin-success-message', message)
  copy.setAttribute('role', 'status')
  const dismiss = () => notice.remove()
  notice.append(mark, copy)
  if (undo) notice.append(button('Undo', 'admin-feedback-undo', () => { dismiss(); undo() }, 'tf-menu-action'))
  notice.append(button('Dismiss', 'admin-feedback-dismiss', dismiss, 'tf-menu-action'))
  host.append(notice)
  return dismiss
}

/** Inline success stays next to the operation and clears when the host is replaced. */
export function confirmStatus(host: HTMLElement, message: string) {
  const mark = element('span', 'admin-success-mark', '✓')
  mark.setAttribute('aria-hidden', 'true')
  host.replaceChildren(mark, ` ${message}`)
}
