import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'

/** Never starts sign-in automatically; existing local gameplay remains accessible. */
export function createAccountWelcomeModal(client: CloudProgressPort, close: () => void, enableDeviceSync?: (owner: string) => void, careerAccountReady?: () => void): HTMLElement {
  const frame = createModalFrame('Welcome to Track Forge', 'Your race. Your garage.', undefined, 'account-welcome-modal')
  frame.body.classList.add('menu-buttons')
  frame.body.append(element('p', 'modal-subtitle', 'Connect your Google account to earn paint cans, complete missions and privately sync your saved tracks, records and ghosts. Racing and the track editor remain available offline.'))
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const signIn = button('Continue with Google', 'welcome-google-sign-in', () => {
    signIn.disabled = true
    offline.disabled = true
    status.textContent = 'Connecting…'
    void client.signIn().then(async account => {
      const ready = !account.authOnly && !account.progress ? await client.initialize() : account
      if (ready.userId !== account.userId) throw new Error('Account changed.')
      careerAccountReady?.()
      if (ready.trackBackupsAllowed) enableDeviceSync?.(ready.userId)
      if (frame.overlay.isConnected) close()
    }).catch((error: unknown) => {
      status.textContent = error instanceof Error ? error.message : 'Google sign-in unavailable.'
      signIn.disabled = false
      offline.disabled = false
    })
  }, 'button button-primary')
  const offline = button('Play offline', 'welcome-play-offline', close)
  frame.body.append(signIn, offline, status, element('p', 'modal-subtitle', 'You can manage your account later in Options → Profile.'))
  return frame.overlay
}
