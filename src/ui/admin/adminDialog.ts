import { button, createUiSurface, element } from '@/ui/dom'
import './adminDialog.css'

let dismiss: (() => void) | undefined
export function dismissAdminDialog() { dismiss?.() }
export function reviewingAdminChange() { return Boolean(dismiss) }

/** One modal decision per owner session. Background work must never accept a pending decision. */
function confirm(message: string, action: string, changes: readonly string[] = []): Promise<boolean> {
  if (dismiss) return Promise.resolve(false)
  const opener = document.activeElement
  const dialog = element('dialog', 'admin-review-dialog')
  const surface = createUiSurface('section', 'admin-review-surface')
  const heading = element('h2', '', action)
  heading.id = 'admin-decision-title'
  const content = element('div', 'admin-review-body')
  const detail = element('p', '', message)
  detail.id = 'admin-decision-description'
  content.append(detail)
  if (changes.length) {
    const list = element('ul', 'admin-review-diff')
    for (const change of changes) list.append(element('li', '', change))
    content.append(list)
  }
  dialog.setAttribute('aria-labelledby', heading.id)
  dialog.setAttribute('aria-describedby', detail.id)
  const actions = element('div', 'admin-review-buttons')
  surface.append(heading, content, actions)
  dialog.append(surface)
  return new Promise(resolve => {
    function finish(approved: boolean) {
      if (dismiss !== cancel) return
      dismiss = undefined
      if (dialog.open) dialog.close()
      dialog.remove()
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
      resolve(approved)
    }
    const cancel = () => finish(false)
    dismiss = cancel
    const back = button('Go back', 'admin-review-cancel', cancel, 'tf-menu-action')
    const intent = /^(Delete|Discard|Revoke|Suspend|Hide|Retire|End|Cancel)/.test(action) ? 'button-danger' : 'tf-menu-action--primary'
    actions.append(back, button(action, 'admin-review-accept', () => finish(true), `tf-menu-action ${intent}`))
    dialog.addEventListener('cancel', event => { event.preventDefault(); cancel() })
    dialog.addEventListener('close', cancel)
    const host = document.querySelector('.admin[data-view]') ?? document.body
    host.append(dialog)
    dialog.showModal()
    back.focus({ preventScroll: true })
  })
}
export const adminDialogs = { confirm }

export function reviewButton(label: string, action: string, review: () => Promise<void>, classes = 'tf-menu-action') {
  return button(label, action, () => { void review() }, classes)
}
