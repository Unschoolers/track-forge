import { button, element } from '@/ui/dom'
import { createModalFrame, setModalTitle } from '@/ui/modals/modalFrame'
import { attachMenuGlass } from '@/ui/menu/menuGlass'

export interface EmailCodePort {
  requestCode(email: string): Promise<{ challengeId: string }>
  verifyCode(challengeId: string, code: string): Promise<void>
}

function field(labelText: string, input: HTMLInputElement) {
    const label = element('label', 'menu-buttons')
    label.append(element('span', 'modal-subtitle', labelText), input)
    return label
  }
function submit(label: string, action: string) {
    const control = button(label, action, () => {}, 'button button-primary')
    control.type = 'submit'
    return control
  }
export function createEmailCodeModal(port: EmailCodePort, close: () => void): HTMLElement {
  let busy = false
  let email = ''
  let challengeId: string | undefined
  const frame = createModalFrame('Sign in with email', 'Get a one-time code in your inbox.',
    () => { if (!busy) close() }, 'email-code-modal', 'dismiss')
  frame.body.classList.add('menu-buttons')
  const content = element('div', 'menu-buttons')
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  frame.body.append(content, status)
  function setBusy(value: boolean) {
    busy = value
    frame.overlay.setAttribute('aria-busy', String(value))
    for (const control of frame.overlay.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button')) control.disabled = value
  }
  async function requestCode() {
    if (busy) return
    setBusy(true)
    status.textContent = 'Sending code…'
    try {
      const challenge = await port.requestCode(email)
      if (!challenge.challengeId) throw new Error('Could not start email sign-in.')
      challengeId = challenge.challengeId
      renderCode()
      status.textContent = 'If the address can receive mail, a code will arrive shortly.'
    } catch (error) { status.textContent = error instanceof Error ? error.message : 'Could not send the code.' }
    finally { setBusy(false) }
  }
  async function verifyCode(code: string) {
    if (busy || !challengeId) return
    setBusy(true)
    status.textContent = 'Verifying code…'
    try { await port.verifyCode(challengeId, code); close() }
    catch (error) { status.textContent = error instanceof Error ? error.message : 'Could not verify the code.' }
    finally { setBusy(false) }
  }
  function renderEmail() {
    challengeId = undefined
    setModalTitle(frame, 'Sign in with email')
    const form = element('form', 'menu-buttons')
    const input = element('input', 'name-input')
    input.type = 'email'; input.name = 'email'; input.autocomplete = 'email'; input.required = true; input.value = email
    form.append(field('Email address', input), submit('Send code', 'email-code-send'))
    form.addEventListener('submit', event => {
      event.preventDefault()
      email = input.value.trim()
      if (email) void requestCode()
    })
    content.replaceChildren(form)
  }
  function renderCode() {
    setModalTitle(frame, 'Enter your code')
    const form = element('form', 'menu-buttons')
    const input = element('input', 'name-input')
    input.type = 'text'; input.name = 'code'; input.inputMode = 'numeric'; input.autocomplete = 'one-time-code'
    input.pattern = '[0-9]{6}'; input.maxLength = 6; input.required = true
    form.append(element('p', 'modal-subtitle', `Code sent to ${email}`), field('One-time code', input), submit('Verify code', 'email-code-verify'))
    form.addEventListener('submit', event => {
      event.preventDefault()
      if (/^[0-9]{6}$/.test(input.value)) void verifyCode(input.value)
    })
    content.replaceChildren(form,
      button('Resend code', 'email-code-resend', () => { void requestCode() }, 'button button-secondary'),
      button('Change email', 'email-code-change', () => {
        if (busy) return
        status.textContent = ''
        renderEmail()
      }, 'button button-secondary'))
  }
  renderEmail()
  return frame.overlay
}

export function openEmailCodeDialog(port: EmailCodePort): Promise<boolean> {
  return new Promise(resolve => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    const siblings = [...document.body.children].filter((node): node is HTMLElement => node instanceof HTMLElement)
    const inert = siblings.map(node => node.inert)
    let completed = false
    const close = () => {
      window.removeEventListener('keydown', onKey, true)
      detachGlass()
      modal.remove()
      siblings.forEach((node, index) => { node.inert = inert[index] ?? false })
      if (previous?.isConnected) previous.focus({ preventScroll: true })
      resolve(completed)
    }
    const modal = createEmailCodeModal({
      requestCode: email => port.requestCode(email),
      async verifyCode(challenge, code) { await port.verifyCode(challenge, code); completed = true },
    }, close)
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' && event.key !== 'Tab') return
      event.preventDefault(); event.stopImmediatePropagation()
      if (event.key === 'Escape') {
        modal.querySelector<HTMLButtonElement>('[data-action="close-dialog"]:not([disabled])')?.click()
        return
      }
      const controls = [...modal.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')]
      if (!controls.length) return
      const index = controls.indexOf(document.activeElement as HTMLElement)
      controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length]?.focus()
    }
    siblings.forEach(node => { node.inert = true })
    document.body.append(modal)
    const detachGlass = attachMenuGlass(document.body, modal)
    window.addEventListener('keydown', onKey, true)
    modal.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.focus({ preventScroll: true })
  })
}
