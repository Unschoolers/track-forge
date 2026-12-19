import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'

/** Presentation only: the caller owns account linking and closes on success. */
export function createSecureAccountModal(link: () => Promise<void>, close: () => void): HTMLElement {
  const frame = createModalFrame('Secure your account', "Don't lose your data!", close, 'secure-account-modal', 'dismiss')
  frame.body.classList.add('menu-buttons')
  frame.body.append(element('p', 'modal-subtitle', 'Your guest account may be lost if you lose this device or after 30 days of inactivity. Connect your account to keep your progress safe.'))
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const dismiss = button('Not now', 'secure-account-dismiss', close)
  const closeButton = frame.header.querySelector<HTMLButtonElement>('.modal-close')
  const connect = button('Continue with Google', 'secure-account-link', () => {
    connect.disabled = true
    dismiss.disabled = true
    if (closeButton) closeButton.disabled = true
    status.textContent = 'Connecting…'
    void Promise.resolve().then(link).catch((error: unknown) => {
      status.textContent = error instanceof Error ? error.message : 'Unable to connect your account.'
      connect.disabled = false
      dismiss.disabled = false
      if (closeButton) closeButton.disabled = false
      if (frame.overlay.isConnected) connect.focus({ preventScroll: true })
    })
  }, 'button button-primary')
  frame.body.append(connect, dismiss, status)
  queueMicrotask(() => { if (frame.overlay.isConnected) connect.focus({ preventScroll: true }) })
  return frame.overlay
}
