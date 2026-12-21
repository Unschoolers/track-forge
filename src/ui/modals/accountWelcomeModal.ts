import { GAME_NAME } from '@/domain/gameBrand'
import { BROWSER_EMAIL_SESSION_NOTICE, openEmailCodeDialog } from '@/ui/modals/emailCodeModal'
import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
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
  const emailOnly = client.emailOnly === true
  const guest = emailOnly ? undefined : options?.startGuest
  frame.body.append(element('p', 'modal-subtitle', guest
    ? 'Race as a guest to earn XP and paint on this device. Guest accounts may expire after 30 days of inactivity or be lost if you lose this device. Offline play has no progression.'
    : emailOnly ? `Continue with email to earn rewards and access your online progress. You can race and edit tracks offline. ${BROWSER_EMAIL_SESSION_NOTICE}`
      : `Connect your ${GAME_NAME} account to earn paint cans, complete missions and privately sync your tracks, records and ghosts. Offline, you can race and edit tracks, but do not earn progression, XP or paint, and have no cloud saves.`))
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const controls: HTMLButtonElement[] = []
  const setBusy = (busy: boolean) => { for (const control of controls) control.disabled = busy }
  const add = (...actions: HTMLButtonElement[]) => {
    controls.push(...actions)
    frame.body.append(...actions)
  }
  const closeWelcome = () => { if (frame.overlay.isConnected) close() }
  async function finishSignIn(account: CloudAccount) {
    const ready = !account.authOnly && !account.progress ? await client.initialize() : account
    if (ready.userId !== account.userId) throw new Error('Account changed.')
    options?.careerAccountReady?.()
    if (!emailOnly && ready.trackBackupsAllowed) enableDeviceSync?.(ready.userId)
  }
  if (guest) add(...createGuestControls(guest, options, status, setBusy, closeWelcome))
  if (!emailOnly) {
    add(button('Continue with Google', 'welcome-google-sign-in', () => {
      setBusy(true)
      status.textContent = 'Connecting…'
      void client.signIn().then(finishSignIn).then(closeWelcome).catch((error: unknown) => {
        status.textContent = error instanceof Error ? error.message : 'Google sign-in unavailable.'
        setBusy(false)
      })
    }, guest ? 'button button-secondary' : 'button button-primary'))
  }
  const email = createWelcomeEmailAction(client, finishSignIn, setBusy, closeWelcome, status)
  if (email) add(email)
  add(button('Play offline', 'welcome-play-offline', close))
  frame.body.append(status, element('p', 'modal-subtitle', 'You can manage your account later in Options → Profile.'))
  return frame.overlay
}

function createWelcomeEmailAction(client: CloudProgressPort, finishSignIn: (account: CloudAccount) => Promise<void>,
  setBusy: (busy: boolean) => void, close: () => void, status: HTMLElement): HTMLButtonElement | undefined {
  const requestEmailCode = client.requestEmailCode?.bind(client)
  const verifyEmailCode = client.verifyEmailCode?.bind(client)
  if (!requestEmailCode || !verifyEmailCode) return undefined
  let pendingOwner: string | undefined
  const action = button('Continue with email', 'welcome-email-sign-in', () => {
    setBusy(true)
    status.textContent = ''
    void connect().catch((error: unknown) => {
      status.textContent = error instanceof Error ? error.message : 'Could not finish account setup.'
      action.textContent = pendingOwner && client.snapshot()?.userId === pendingOwner ? 'Retry account setup' : 'Continue with email'
    }).finally(() => setBusy(false))
  }, client.emailOnly ? 'button button-primary' : 'button button-secondary')
  return action

  async function connect() {
    const current = pendingOwner ? client.snapshot() : undefined
    if (current && current.userId === pendingOwner) {
      await finishSignIn(current)
      close()
      return
    }
    pendingOwner = undefined
    if (!requestEmailCode || !verifyEmailCode) return
    let verified: CloudAccount | undefined
    const done = await openEmailCodeDialog({
      requestCode: requestEmailCode,
      async verifyCode(challenge, code) {
        const account = await verifyEmailCode(challenge, code, false)
        if (client.emailOnly) verified = account
        else await finishSignIn(account)
      },
    })
    if (!done) return
    if (verified) {
      pendingOwner = verified.userId
      await finishSignIn(verified)
    }
    close()
  }
}

function createGuestControls(startGuest: () => Promise<void>, options: AccountWelcomeOptions | undefined,
  status: HTMLElement, setBusy: (busy: boolean) => void, close: () => void): HTMLButtonElement[] {
  const reset = button('Reset unavailable guest', 'welcome-reset-guest', () => {
    if (!options?.forgetGuest || !window.confirm('This permanently removes the guest recovery data from this device. Guest progress may be lost and cannot be recovered. Continue?')) return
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
  const guest = button('Start racing as guest', 'welcome-start-guest', () => {
    setBusy(true)
    status.textContent = 'Starting…'
    void Promise.resolve().then(startGuest).then(() => {
      options?.careerAccountReady?.()
      close()
    }).catch((error: unknown) => {
      status.textContent = error instanceof Error ? error.message : 'Guest play unavailable.'
      reset.hidden = !options?.forgetGuest
      setBusy(false)
    })
  }, 'button button-primary')
  return [guest, reset]
}
