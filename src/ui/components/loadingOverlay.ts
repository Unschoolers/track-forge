import { createUiSurface, element } from '@/ui/dom'

/** Transient screen-level reads use one fixed, non-interactive status per destination. */
export function setLoadingOverlay(host: HTMLElement, message: string | undefined): void {
  const existing = host.querySelector<HTMLElement>(':scope > .loading-overlay')
  if (!message) {
    existing?.remove()
    return
  }
  if (existing) {
    const detail = existing.querySelector('.visually-hidden')
    if (detail && detail.textContent !== message) detail.textContent = message
    return
  }
  // Transient dense status uses the shared painted glass notification material, not a lens.
  const status = createUiSurface('div', 'loading-overlay', 'dense')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  status.setAttribute('aria-atomic', 'true')
  const label = element('span', undefined, 'Loading…')
  label.setAttribute('aria-hidden', 'true')
  status.append(label, element('span', 'visually-hidden', message))
  host.append(status)
}
