// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createEmailCodeModal, openEmailCodeDialog } from '@/ui/modals/emailCodeModal'
import { requireFixture } from '../fixtures/requireFixture'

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
  expect(document.activeElement).not.toBe(input('email'))
  input('email').value = 'driver@example.com'
  submit()
  await vi.waitFor(() => expect(input('code').autocomplete).toBe('one-time-code'))
  expect(requestCode).toHaveBeenCalledExactlyOnceWith('driver@example.com')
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
