// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createEmailCodeModal, openEmailCodeDialog } from '@/ui/modals/emailCodeModal'
import { requireFixture } from '../fixtures/requireFixture'

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

function mount() {
  const requestCode = vi.fn(async (_email: string) => ({ challengeId: 'challenge' }))
  const verifyCode = vi.fn(async (_challenge: string, _code: string) => {})
  const close = vi.fn()
  const root = createEmailCodeModal({ requestCode, verifyCode }, close)
  const input = (name: string) => requireFixture(root.querySelector<HTMLInputElement>(`input[name="${name}"]`))
  const submit = () => requireFixture(root.querySelector('form')).requestSubmit()
  const click = (action: string) => requireFixture(root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)).click()
  return { root, requestCode, verifyCode, close, input, submit, click }
}

it('requires deliberate entry and verifies the returned challenge', async () => {
  const { root, requestCode, verifyCode, close, input, submit } = mount()
  expect(root.dataset.uiMaterial).toBe('glass')
  expect(input('email').autocomplete).toBe('email')
  expect(input('email').inputMode).toBe('email')
  expect(input('email').autocapitalize).toBe('none')
  expect(document.activeElement).not.toBe(input('email'))
  input('email').value = 'driver@example.com'
  submit()
  await vi.waitFor(() => expect(input('code').autocomplete).toBe('one-time-code'))
  expect(requestCode).toHaveBeenCalledExactlyOnceWith('driver@example.com')
  expect(input('code').inputMode).toBe('numeric')
  expect(input('code').placeholder).toBe('000000')
  expect(input('code').maxLength).toBe(6)
  expect(root.querySelector('.modal-header .modal-subtitle')?.textContent).toBe('Code requested for driver@example.com')
  expect(root.querySelector('[role="status"]')?.textContent).toBe('')
  expect(root.querySelector('.email-code-alternatives')?.children).toHaveLength(2)
  expect(document.activeElement).not.toBe(input('code'))
  input('code').value = '012345'
  submit()
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(verifyCode).toHaveBeenCalledExactlyOnceWith('challenge', '012345')
})

it('replaces the challenge on resend and preserves the dialog on failure', async () => {
  const { root, requestCode, verifyCode, close, input, submit, click } = mount()
  requestCode.mockResolvedValueOnce({ challengeId: 'first' }).mockResolvedValueOnce({ challengeId: 'second' })
  verifyCode.mockRejectedValueOnce(new Error('Expired'))
  input('email').value = 'driver@example.com'
  submit()
  await vi.waitFor(() => expect(input('code').disabled).toBe(false))
  click('email-code-resend')
  await vi.waitFor(() => expect(requestCode).toHaveBeenCalledTimes(2))
  await vi.waitFor(() => expect(input('code').disabled).toBe(false))
  input('code').value = '123456'
  submit()
  await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe('Expired'))
  expect(verifyCode).toHaveBeenCalledExactlyOnceWith('second', '123456')
  expect(close).not.toHaveBeenCalled()
  click('email-code-change')
  expect(input('email').value).toBe('driver@example.com')
})

it('restores the underlying screen on cancellation', async () => {
  const port = { requestCode: vi.fn(), verifyCode: vi.fn() }
  const result = openEmailCodeDialog(port)
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await expect(result).resolves.toBe(false)
  expect(document.querySelector('.email-code-modal')).toBeNull()
})


it('mounts inside the app material hierarchy and handles Android Back before the underlying screen', async () => {
  document.body.innerHTML = '<div id="app"><div id="ui-root" data-graphics-quality="low"><button>Open</button></div><div id="already-inert"></div></div>'
  const app = requireFixture(document.querySelector<HTMLElement>('#app'))
  const ui = requireFixture(app.querySelector<HTMLElement>('#ui-root'))
  const inert = requireFixture(app.querySelector<HTMLElement>('#already-inert'))
  const previous = requireFixture(ui.querySelector('button'))
  inert.inert = true
  previous.focus()
  const onBack = vi.fn()
  window.addEventListener('trackforge:android-back', onBack)
  try {
    const result = openEmailCodeDialog({ requestCode: vi.fn(), verifyCode: vi.fn() })
    const modal = requireFixture(app.querySelector<HTMLElement>(':scope > .email-code-modal'))
    expect(modal.dataset.menuMaterial).toBe('static')
    expect(modal.dataset.graphicsQuality).toBe('low')
    expect(modal.querySelector('lg-panel')).toBeNull()
    expect(ui.inert).toBe(true)
    expect(document.activeElement).toBe(modal.querySelector('[data-action="close-dialog"]'))
    const back = new Event('trackforge:android-back', { cancelable: true })
    window.dispatchEvent(back)
    await expect(result).resolves.toBe(false)
    expect(back.defaultPrevented).toBe(true)
    expect(onBack).not.toHaveBeenCalled()
    expect(ui.inert).toBe(false)
    expect(inert.inert).toBe(true)
    expect(document.activeElement).toBe(previous)
    window.dispatchEvent(new Event('trackforge:android-back'))
    expect(onBack).toHaveBeenCalledOnce()
  } finally {
    window.removeEventListener('trackforge:android-back', onBack)
  }
})

it('keeps the dialog inside the visible viewport as the keyboard opens and closes', async () => {
  const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0 })
  vi.stubGlobal('visualViewport', viewport)
  const result = openEmailCodeDialog({ requestCode: vi.fn(), verifyCode: vi.fn() })
  const modal = requireFixture(document.querySelector<HTMLElement>('.email-code-modal'))
  expect(modal.style.getPropertyValue('--email-code-viewport-height')).toBe('800px')
  viewport.height = 342
  viewport.offsetTop = 30
  viewport.dispatchEvent(new Event('resize'))
  expect(modal.style.getPropertyValue('--email-code-viewport-height')).toBe('342px')
  expect(modal.style.getPropertyValue('--email-code-viewport-top')).toBe('30px')
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
  await expect(result).resolves.toBe(false)
  viewport.height = 800
  viewport.dispatchEvent(new Event('resize'))
  expect(modal.style.getPropertyValue('--email-code-viewport-height')).toBe('342px')
})
