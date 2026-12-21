import { button, element } from '@/ui/dom'
import { createModalFrame, setModalTitle } from '@/ui/modals/modalFrame'
import { attachMenuGlass } from '@/ui/menu/menuGlass'
import { attachGlassTouch } from '@/ui/menu/glassTouch'

export const BROWSER_EMAIL_SESSION_NOTICE = 'Reloading this page requires a new email code.'

export interface EmailCodePort {
  requestCode(email: string): Promise<{ challengeId: string }>
  verifyCode(challengeId: string, code: string): Promise<void>
}

function field(labelText: string, input: HTMLInputElement) {
  const label = element('label', 'email-code-field')
  label.append(element('span', 'name-label', labelText), input)
  return label
}

function submit(label: string, action: string) {
  const control = button(label, action, () => {}, 'button button-primary')
  control.type = 'submit'
  return control
}

function codeInput(): HTMLInputElement {
  const input = element('input', 'name-input email-code-input')
  input.type = 'text'
  input.name = 'code'
  input.inputMode = 'numeric'
  input.autocomplete = 'one-time-code'
  input.placeholder = '000000'
  input.pattern = '[0-9]{6}'
  input.maxLength = 6
  input.required = true
  input.enterKeyHint = 'done'
  input.spellcheck = false
  return input
}
export function createEmailCodeModal(port: EmailCodePort, close: () => void): HTMLElement {
  let busy = false
  let email = ''
  let challengeId: string | undefined
  const frame = createModalFrame('Sign in with email', 'Get a one-time code in your inbox.',
    () => { if (!busy) close() }, 'email-code-modal', 'dismiss')
  const content = element('div', 'email-code-content')
  const status = element('p', 'modal-subtitle email-code-status')
  const subtitle = frame.header.querySelector('p')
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
      status.textContent = ''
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
    if (subtitle) subtitle.textContent = 'Get a one-time code in your inbox.'
    const form = element('form', 'email-code-form')
    const input = element('input', 'name-input')
    input.type = 'email'; input.name = 'email'; input.autocomplete = 'email'; input.required = true; input.value = email
    input.placeholder = 'you@example.com'
    input.inputMode = 'email'
    input.autocapitalize = 'none'
    input.spellcheck = false
    input.enterKeyHint = 'go'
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
    if (subtitle) subtitle.textContent = `Code requested for ${email}`
    const form = element('form', 'email-code-form')
    const input = codeInput()
    form.append(field('6-digit code', input), submit('Verify code', 'email-code-verify'))
    form.addEventListener('submit', event => {
      event.preventDefault()
      if (/^[0-9]{6}$/.test(input.value)) void verifyCode(input.value)
    })
    const alternatives = element('div', 'email-code-alternatives')
    alternatives.append(
      button('Resend code', 'email-code-resend', () => { void requestCode() }, 'button button-secondary'),
      button('Change email', 'email-code-change', () => {
        if (busy) return
        status.textContent = ''
        renderEmail()
      }, 'button button-secondary'))
    content.replaceChildren(form, alternatives)
  }
  renderEmail()
  return frame.overlay
}

// Keep the dialog outside the rebuilt UI root, but inside the shared material
// and viewport hierarchy. Account synchronization can rebuild the screen below it.
function dialogHost() {
  return document.getElementById('app') ?? document.body
}

function suspendBackground(host: HTMLElement): () => void {
  const nodes = [...host.children, ...[...document.body.children].filter(node => node !== host && host !== document.body)]
    .filter((node): node is HTMLElement => node instanceof HTMLElement)
  const previous = nodes.map(node => node.inert)
  nodes.forEach(node => { node.inert = true })
  return () => nodes.forEach((node, index) => { node.inert = previous[index] ?? false })
}

function trackVisibleViewport(modal: HTMLElement): () => void {
  const viewport = window.visualViewport
  if (!viewport) return () => undefined
  const sync = () => {
    modal.style.setProperty('--email-code-viewport-height', `${viewport.height}px`)
    modal.style.setProperty('--email-code-viewport-top', `${viewport.offsetTop}px`)
    const active = document.activeElement
    if (active instanceof HTMLInputElement && modal.contains(active)) active.scrollIntoView?.({ block: 'nearest' })
  }
  viewport.addEventListener('resize', sync)
  viewport.addEventListener('scroll', sync)
  sync()
  return () => {
    viewport.removeEventListener('resize', sync)
    viewport.removeEventListener('scroll', sync)
  }
}

function focusNextControl(modal: HTMLElement, backwards: boolean): void {
  const controls = [...modal.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled])')]
  if (!controls.length) return
  const index = controls.indexOf(document.activeElement as HTMLElement)
  const next = index < 0 ? (backwards ? controls.length - 1 : 0) :
    (index + (backwards ? -1 : 1) + controls.length) % controls.length
  controls[next]?.focus()
}

function bindDialogDismissal(modal: HTMLElement): () => void {
  const lifetime = new AbortController()
  const close = () => modal.querySelector<HTMLButtonElement>('[data-action="close-dialog"]:not([disabled])')?.click()
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' && event.key !== 'Tab') return
    event.preventDefault()
    event.stopImmediatePropagation()
    if (event.key === 'Escape') close()
    else focusNextControl(modal, event.shiftKey)
  }, { capture: true, signal: lifetime.signal })
  window.addEventListener('trackforge:android-back', event => {
    event.preventDefault()
    event.stopImmediatePropagation()
    close()
  }, { capture: true, signal: lifetime.signal })
  return () => lifetime.abort()
}

export function openEmailCodeDialog(port: EmailCodePort): Promise<boolean> {
  return new Promise(resolve => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
    const host = dialogHost()
    const restoreBackground = suspendBackground(host)
    let completed = false
    const close = () => {
      detachDismissal()
      detachViewport()
      detachTouch()
      detachGlass()
      modal.remove()
      restoreBackground()
      if (previous?.isConnected) previous.focus({ preventScroll: true })
      resolve(completed)
    }
    const modal = createEmailCodeModal({
      requestCode: email => port.requestCode(email),
      async verifyCode(challenge, code) { await port.verifyCode(challenge, code); completed = true },
    }, close)
    const quality = host.querySelector<HTMLElement>('#ui-root')?.dataset.graphicsQuality
    if (quality) modal.dataset.graphicsQuality = quality
    host.append(modal)
    const detachGlass = attachMenuGlass(modal, modal)
    const detachTouch = attachGlassTouch(modal)
    const detachViewport = trackVisibleViewport(modal)
    const detachDismissal = bindDialogDismissal(modal)
    modal.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.focus({ preventScroll: true })
  })
}
