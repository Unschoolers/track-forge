import { GAME_NAME } from '@/domain/gameBrand'
import { openEmailCodeDialog } from '@/ui/modals/emailCodeModal'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { button, element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'

export interface AccountWelcomeOptions {
  readonly careerAccountReady?: () => void
  readonly startGuest?: () => Promise<void>
  readonly forgetGuest?: () => Promise<void>
}

/** Never starts sign-in automatically; existing local gameplay remains accessible. */
export function createAccountWelcomeModal(client: CloudProgressPort, close: () => void, enableDeviceSync?: (owner: string) => void, options?: AccountWelcomeOptions): HTMLElement {
  const frame = createModalFrame(`Welcome to ${GAME_NAME}`, 'Your race. Your garage.', undefined, 'account-welcome-modal')
  frame.body.classList.add('menu-buttons')
  const guestAvailable = Boolean(options?.startGuest)
  frame.body.append(element('p', 'modal-subtitle', guestAvailable
    ? 'Race as a guest to earn XP and paint on this device. Guest accounts may expire after 30 days of inactivity or be lost if you lose this device. Offline play has no progression.'
    : `Connect your ${GAME_NAME} account to earn paint cans, complete missions and privately sync your tracks, records and ghosts. Offline, you can race and edit tracks, but do not earn progression, XP or paint, and have no cloud saves.`))
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const controls: HTMLButtonElement[] = []
  const setBusy = (busy: boolean) => { for (const control of controls) control.disabled = busy }
  if (options?.startGuest) {
    const reset = button('Reset unavailable guest', 'welcome-reset-guest', () => {
      if (!options.forgetGuest || !window.confirm('This permanently removes the guest recovery data from this device. Guest progress may be lost and cannot be recovered. Continue?')) return
      setBusy(true)
      status.textContent = 'Resetting guest…'
      void options.forgetGuest().then(() => {
        status.textContent = 'Guest data removed. You can start a new guest.'
        reset.hidden = true
      }).catch((error: unknown) => {
        status.textContent = error instanceof Error ? error.message : 'Could not reset guest data.'
      }).finally(() => setBusy(false))
    }, 'button button-secondary')
    reset.hidden = true
    controls.push(reset)
    const startGuest = options.startGuest
    const guest = button('Start racing as guest', 'welcome-start-guest', () => {
      setBusy(true)
      status.textContent = 'Starting…'
      void Promise.resolve().then(startGuest).then(() => {
        options.careerAccountReady?.()
        if (frame.overlay.isConnected) close()
      }).catch((error: unknown) => {
        status.textContent = error instanceof Error ? error.message : 'Guest play unavailable.'
        reset.hidden = !options.forgetGuest
        setBusy(false)
      })
    }, 'button button-primary')
    controls.push(guest)
    frame.body.append(guest, reset)
  }
  const signIn = button('Continue with Google', 'welcome-google-sign-in', () => {
    setBusy(true)
    status.textContent = 'Connecting…'
    void client.signIn().then(async account => {
      const ready = !account.authOnly && !account.progress ? await client.initialize() : account
      if (ready.userId !== account.userId) throw new Error('Account changed.')
      options?.careerAccountReady?.()
      if (ready.trackBackupsAllowed) enableDeviceSync?.(ready.userId)
      if (frame.overlay.isConnected) close()
    }).catch((error: unknown) => {
      status.textContent = error instanceof Error ? error.message : 'Google sign-in unavailable.'
      setBusy(false)
    })
  }, guestAvailable ? 'button button-secondary' : 'button button-primary')
  const offline = button('Play offline', 'welcome-play-offline', close)
  controls.push(signIn, offline)
  frame.body.append(signIn)
  const requestEmailCode = client.requestEmailCode?.bind(client)
  const verifyEmailCode = client.verifyEmailCode?.bind(client)
  if (requestEmailCode && verifyEmailCode) {
    const email = button('Continue with email', 'welcome-email-sign-in', () => {
      setBusy(true)
      void openEmailCodeDialog({
        requestCode: address => requestEmailCode(address),
        async verifyCode(challenge, code) {
          const account = await verifyEmailCode(challenge, code, false)
          const ready = !account.authOnly && !account.progress ? await client.initialize() : account
          if (ready.userId !== account.userId) throw new Error('Account changed.')
          options?.careerAccountReady?.()
          if (ready.trackBackupsAllowed) enableDeviceSync?.(ready.userId)
        },
      }).then(done => { if (done && frame.overlay.isConnected) close() }).finally(() => setBusy(false))
    }, 'button button-secondary')
    controls.push(email)
    frame.body.append(email)
  }
  frame.body.append(offline, status, element('p', 'modal-subtitle', 'You can manage your account later in Options → Profile.'))
  return frame.overlay
}
