import { GuestLinkConflict } from '@/application/progression/deviceSession'
import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'

/** Presentation only: the caller owns account linking and closes on success. */
export function createSecureAccountModal(link: () => Promise<void>, close: () => void, switchAccount?: () => Promise<void>, recoverLink?: () => Promise<void>): HTMLElement {
  const frame = createModalFrame('Secure your account', "Don't lose your data!", close, 'secure-account-modal', 'dismiss')
  frame.body.classList.add('menu-buttons')
  frame.body.append(element('p', 'modal-subtitle', 'Your guest account may be lost if you lose this device or after 30 days of inactivity. Connect your account to keep your progress safe.'))
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const dismiss = button('Not now', 'secure-account-dismiss', close)
  const closeButton = frame.header.querySelector<HTMLButtonElement>('.modal-close')
  const switchControl = button('Switch to existing account', 'secure-account-switch', () => {
    if (!switchAccount) return
    setBusy(true)
    status.textContent = 'Connecting…'
    void switchAccount().catch(showError)
  }, 'button button-secondary')
  switchControl.hidden = true
  const recovery = button('Recover a previous link', 'secure-account-recover', () => {
    if (!recoverLink) return
    setBusy(true)
    status.textContent = 'Checking account…'
    void recoverLink().catch(showError)
  }, 'button button-secondary')
  recovery.hidden = true
  const setBusy = (busy: boolean) => {
    connect.disabled = busy
    dismiss.disabled = busy
    switchControl.disabled = busy
    recovery.disabled = busy
    if (closeButton) closeButton.disabled = busy
  }
  const showError = (error: unknown) => {
    if (error instanceof GuestLinkConflict && switchAccount) {
      status.textContent = 'This Google account already has a Track Forge account. Switch to it, or choose Not now to keep playing as this guest. Progress is not merged.'
      switchControl.hidden = false
    } else {
      status.textContent = error instanceof Error ? error.message : 'Unable to connect your account.'
      recovery.hidden = !recoverLink
    }
    setBusy(false)
    if (frame.overlay.isConnected) connect.focus({ preventScroll: true })
  }
  const connect = button('Continue with Google', 'secure-account-link', () => {
    setBusy(true)
    status.textContent = 'Connecting…'
    void Promise.resolve().then(link).catch(showError)
  }, 'button button-primary')
  frame.body.append(connect, switchControl, recovery, dismiss, status)
  queueMicrotask(() => { if (frame.overlay.isConnected) connect.focus({ preventScroll: true }) })
  return frame.overlay
}
