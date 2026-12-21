import { openEmailCodeDialog, type EmailCodePort } from '@/ui/modals/emailCodeModal'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { attachMenuGlass } from '@/ui/menu/menuGlass'
import { createSecureAccountModal, type ChooseGuestAccount } from '@/ui/modals/secureAccountModal'

interface GuestAccountActions {
  readonly email?: EmailCodePort
  readonly switchAccount?: () => Promise<void>
  readonly recoverLink?: () => Promise<void>
  readonly chooseAccount?: ChooseGuestAccount
}

export function guestAccountActions(cloud: CloudProgressPort | undefined): GuestAccountActions {
  const requestEmailCode = cloud?.requestEmailCode?.bind(cloud)
  const verifyEmailCode = cloud?.verifyEmailCode?.bind(cloud)
  return {
    ...(requestEmailCode && verifyEmailCode ? {
      email: {
        requestCode: address => requestEmailCode(address),
        verifyCode: async (challenge, code) => { await verifyEmailCode(challenge, code, true) },
      } satisfies EmailCodePort,
    } : {}),
    ...(cloud ? { switchAccount: async () => { await cloud.signIn() } } : {}),
    ...(cloud?.recoverLinkedGuest ? { recoverLink: async () => { await cloud.recoverLinkedGuest?.() } } : {}),
    ...(cloud?.chooseGuestAccount ? {
      chooseAccount: async (choice, comparison) => { await cloud.chooseGuestAccount?.(choice, comparison) },
    } : {}),
  }
}

/** Owns a single nested prompt without changing the underlying navigation state. */
export class GuestAccountPrompt {
  private closeCurrent: ((notify?: boolean) => void) | undefined

  show(root: HTMLElement, link: () => Promise<void>, onClose: () => void = () => {}, actions: GuestAccountActions = {}): void {
    if (this.closeCurrent) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    const children = [...root.children].filter((child): child is HTMLElement => child instanceof HTMLElement)
    const inert = children.map(child => child.inert)
    for (const child of children) child.inert = true
    const close = (notify = true) => {
      if (this.closeCurrent !== close) return
      document.removeEventListener('keydown', onKey, true)
      detachGlass()
      modal.remove()
      children.forEach((child, index) => { child.inert = inert[index] ?? false })
      this.closeCurrent = undefined
      if (previous?.isConnected) previous.focus()
      if (notify) onClose()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault(); event.stopImmediatePropagation()
        if (!modal.querySelector<HTMLButtonElement>('[data-action="secure-account-dismiss"]')?.disabled) close()
        return
      }
      if (event.key !== 'Tab') return
      const controls = [...modal.querySelectorAll<HTMLButtonElement>('button:not([disabled])')].filter(control => !control.closest('[hidden]'))
      const first = controls[0], last = controls.at(-1)
      if (event.shiftKey && document.activeElement === first && last) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last && first) { event.preventDefault(); first.focus() }
      event.stopImmediatePropagation()
    }
    const { switchAccount, recoverLink, chooseAccount, email } = actions
    const modal = createSecureAccountModal(async () => { await link(); close() }, close, switchAccount ? async () => { await switchAccount(); close() } : undefined,
      recoverLink ? async () => { await recoverLink(); close() } : undefined,
      {
        ...(chooseAccount ? { chooseAccount: async (choice, comparison) => { await chooseAccount(choice, comparison); close() } } : {}),
        ...(email ? { openEmail: async () => {
          const done = await openEmailCodeDialog(email)
          if (done) close()
          return done
        } } : {}),
      })
    this.closeCurrent = close
    root.append(modal)
    const detachGlass = attachMenuGlass(root, modal)
    document.addEventListener('keydown', onKey, true)
    modal.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus()
  }

  isOpen(): boolean { return this.closeCurrent !== undefined }
  close(notify = true): void { this.closeCurrent?.(notify) }
}
