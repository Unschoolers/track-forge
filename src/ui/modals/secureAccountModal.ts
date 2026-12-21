import { GAME_NAME } from '@/domain/gameBrand'
import { GuestLinkConflict } from '@/application/progression/deviceSession'
import type { AccountChoice, AccountChoiceComparison, AccountChoiceSummary } from '@/domain/progression/accountChoice'
import { button, createUiSurface, element } from '@/ui/dom'
import { createModalFrame, setModalTitle, type ModalFrame } from '@/ui/modals/modalFrame'

export type ChooseGuestAccount = (choice: AccountChoice, comparison: AccountChoiceComparison) => Promise<void>

function preferredChoice(comparison: AccountChoiceComparison): AccountChoice {
  return comparison.guest.xp > comparison.existing.xp ? 'guest' : 'existing'
}

function profileChoice(choice: AccountChoice, summary: AccountChoiceSummary, select: () => void): HTMLButtonElement {
  const control = button('', `secure-account-choice-${choice}`, select, 'button button-secondary account-choice-option')
  control.append(element('strong', 'account-choice-name', choice === 'guest' ? 'This guest' : 'Existing account'))
  const stats = element('span', 'account-choice-stats')
  for (const [label, value] of [['XP', summary.xp], ['Paint cans', summary.cans], ['Legendary items', summary.legendary]] as const) {
    const row = element('span', 'account-choice-stat')
    row.append(element('span', undefined, label), element('strong', undefined, value.toLocaleString()))
    stats.append(row)
  }
  control.append(stats)
  return control
}

function createComparison(comparison: AccountChoiceComparison) {
  const group = createUiSurface('fieldset', 'account-choice-group', 'dense')
  group.append(element('legend', undefined, 'Choose the profile to keep'))
  const options = element('div', 'account-choice-options')
  const consequence = element('p', 'modal-subtitle account-choice-consequence')
  let selected = preferredChoice(comparison)
  const select = (choice: AccountChoice) => {
    selected = choice
    guest.setAttribute('aria-pressed', String(choice === 'guest'))
    existing.setAttribute('aria-pressed', String(choice === 'existing'))
    consequence.textContent = choice === 'guest'
      ? 'Your existing account will be archived and permanently deleted 30 days after confirmation. The profiles will not be merged. If your existing account already entered this Cup, you can compete again in the next Cup.'
      : 'This guest profile will expire after 30 days of inactivity. The profiles will not be merged.'
  }
  const guest = profileChoice('guest', comparison.guest, () => select('guest'))
  const existing = profileChoice('existing', comparison.existing, () => select('existing'))
  options.append(guest, existing)
  group.append(options, consequence)
  select(selected)
  return { group, selection: () => selected, focus: () => (selected === 'guest' ? guest : existing).focus() }
}

function setBusy(frame: ModalFrame, busy: boolean): void {
  for (const control of frame.overlay.querySelectorAll<HTMLButtonElement>('button')) control.disabled = busy
  frame.overlay.setAttribute('aria-busy', String(busy))
}

function comparisonTitle(frame: ModalFrame): void {
  setModalTitle(frame, 'Choose your profile')
  const subtitle = frame.header.querySelector('.modal-subtitle')
  if (subtitle) subtitle.textContent = 'Review both profiles before confirming.'
}

type RunAccountAction = (action: () => Promise<void>, message: string) => void

function createLinkActions(link: () => Promise<void>, switchAccount: (() => Promise<void>) | undefined,
  recoverLink: (() => Promise<void>) | undefined, run: RunAccountAction) {
  const switchControl = button('Sign in to existing account', 'secure-account-switch', () => {
    if (switchAccount) run(switchAccount, 'Connecting…')
  }, 'button button-secondary')
  const recovery = button('Recover a previous link', 'secure-account-recover', () => {
    if (recoverLink) run(recoverLink, 'Checking account…')
  }, 'button button-secondary')
  const connect = button('Continue with Google', 'secure-account-link', () => run(link, 'Connecting…'), 'button button-primary')
  switchControl.hidden = recovery.hidden = true
  return { switchControl, recovery, connect }
}

function accountModalOptions(options?: ChooseGuestAccount | { chooseAccount?: ChooseGuestAccount; openEmail?: () => Promise<boolean> }) {
  return typeof options === 'function' ? { chooseAccount: options, openEmail: undefined } : options ?? {}
}

function emailAction(openEmail: (() => Promise<boolean>) | undefined, run: RunAccountAction, frame: ModalFrame, status: HTMLElement) {
  if (!openEmail) return undefined
  return button('Continue with email', 'secure-account-email', () => {
    run(async () => {
      if (!await openEmail()) { setBusy(frame, false); status.textContent = '' }
    }, 'Opening email sign-in…')
  }, 'button button-secondary')
}

/** Presentation only: the caller owns linking and closes on success. */
export function createSecureAccountModal(
  link: () => Promise<void>, close: () => void, switchAccount?: () => Promise<void>,
  recoverLink?: () => Promise<void>, options?: ChooseGuestAccount | { chooseAccount?: ChooseGuestAccount; openEmail?: () => Promise<boolean> },
): HTMLElement {
  const { chooseAccount, openEmail } = accountModalOptions(options)
  const frame = createModalFrame('Secure your account', "Don't lose your data!", close, 'secure-account-modal', 'dismiss')
  frame.body.classList.add('menu-buttons')
  const introduction = element('p', 'modal-subtitle', 'Your guest account may be lost if you lose this device or after 30 days of inactivity. Connect your account to keep your progress safe.')
  frame.body.append(introduction)
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const comparisonArea = element('div', 'account-choice-area')
  comparisonArea.hidden = true
  let comparisonView: ReturnType<typeof createComparison> | undefined
  let comparison: AccountChoiceComparison | undefined
  let choiceAttempted = false
  const dismiss = button('Not now', 'secure-account-dismiss', close)
  const { switchControl, recovery, connect } = createLinkActions(link, switchAccount, recoverLink, run)
  const email = emailAction(openEmail, run, frame, status)
  const confirm = button('Confirm profile choice', 'secure-account-confirm', () => {
    if (!chooseAccount || !comparison || !comparisonView) return
    const current = comparison
    const choice = comparisonView.selection()
    choiceAttempted = true
    run(() => chooseAccount(choice, current), 'Saving your choice…')
  }, 'button button-primary')
  confirm.hidden = true

  function showComparison(next: AccountChoiceComparison): void {
    comparison = next
    choiceAttempted = false
    comparisonView = createComparison(next)
    comparisonTitle(frame)
    introduction.hidden = true
    comparisonArea.replaceChildren(comparisonView.group)
    comparisonArea.hidden = false
    if (email) email.hidden = true
    connect.hidden = switchControl.hidden = recovery.hidden = true
    confirm.hidden = false
    confirm.textContent = 'Confirm profile choice'
    dismiss.textContent = 'Keep playing as guest'
    status.textContent = `This Google account already has a ${GAME_NAME} profile. Compare progress before confirming.`
    comparisonView.focus()
  }

  function showError(error: unknown): void {
    setBusy(frame, false)
    if (error instanceof GuestLinkConflict && error.comparison && chooseAccount) {
      showComparison(error.comparison)
      return
    }
    if (choiceAttempted) {
      status.textContent = 'Could not finish this account choice. Retry or recover the previous link.'
      recovery.hidden = !recoverLink
      confirm.textContent = 'Retry profile choice'
      dismiss.textContent = 'Close'
      for (const option of comparisonArea.querySelectorAll<HTMLButtonElement>('button')) option.disabled = true
    } else if (error instanceof GuestLinkConflict && chooseAccount) {
      status.textContent = 'Account comparison is unavailable. Retry connecting or recover a previous link.'
      recovery.hidden = !recoverLink
    } else if (error instanceof GuestLinkConflict && switchAccount && !comparisonView) {
      status.textContent = `This Google account already has a ${GAME_NAME} account. Sign in to it, or choose Not now to keep playing as this guest. Progress is not merged.`
      switchControl.hidden = false
    } else {
      status.textContent = error instanceof Error ? error.message : 'Unable to connect your account.'
      recovery.hidden = !recoverLink || Boolean(comparisonView)
    }
    if (!frame.overlay.isConnected) return
    if (comparisonView) confirm.focus({ preventScroll: true })
    else connect.focus({ preventScroll: true })
  }

  function run(action: () => Promise<void>, message: string): void {
    setBusy(frame, true)
    status.textContent = message
    void Promise.resolve().then(action).catch(showError)
  }

  frame.body.append(status, connect)
  if (email) frame.body.append(email)
  frame.body.append(switchControl, recovery, comparisonArea, confirm, dismiss)
  queueMicrotask(() => { if (frame.overlay.isConnected) connect.focus({ preventScroll: true }) })
  return frame.overlay
}
