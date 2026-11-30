import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from '@/ui/modals/modalFrame'

/** Never starts sign-in automatically; existing local gameplay remains accessible. */
export function createAccountWelcomeModal(client: CloudProgressPort, close: () => void): HTMLElement {
  const frame = createModalFrame('Welcome to Track Forge', 'Your race. Your garage.', undefined, 'account-welcome-modal')
  frame.body.classList.add('menu-buttons')
  frame.body.append(element('p', 'modal-subtitle', 'Connect your Google account to access cloud features across devices. An account is optional.'))
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const signIn = createMenuAction('Continue with Google', 'welcome-google-sign-in', () => {
    signIn.disabled = true
    offline.disabled = true
    status.textContent = 'Connecting…'
    void client.signIn().then(() => {
      if (frame.overlay.isConnected) close()
    }).catch((error: unknown) => {
      status.textContent = error instanceof Error ? error.message : 'Google sign-in unavailable.'
      signIn.disabled = false
      offline.disabled = false
    })
  }, 'primary')
  const offline = createMenuAction('Play offline', 'welcome-play-offline', close)
  frame.body.append(signIn, offline, status, element('p', 'modal-subtitle', 'You can manage your account later in Options → Profile.'))
  return frame.overlay
}
