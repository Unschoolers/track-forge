import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { CloudProgressClient, type CloudAccount, type CloudProgressPort } from '@/application/progression/cloudProgress'
import { createAccountWelcomeModal } from '@/ui/modals/accountWelcomeModal'

afterEach(() => document.body.replaceChildren())

function mount() {
  const requestCredential = vi.fn(async () => 'token')
  const transport = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
    userId: '1001', progress: null, authOnly: true,
  })))
  const client = new CloudProgressClient('https://game.example/api', {
    requestCredential, clearCredentialState: vi.fn(async () => undefined),
  }, transport, { mode: true })
  const close = vi.fn()
  const root = createAccountWelcomeModal(client, close)
  document.body.append(root)
  const click = (action: string) => requireFixture(root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)).click()
  return { root, requestCredential, transport, close, click }
}

it('does not request credentials or contact the API until the player opts in', () => {
  const { root, click, requestCredential, transport, close } = mount()
  expect(root.textContent).toContain('Offline, you can race and edit tracks, but do not earn progression, XP or paint, and have no cloud saves.')
  click('welcome-play-offline')
  expect(close).toHaveBeenCalledOnce()
  expect(requestCredential).not.toHaveBeenCalled()
  expect(transport).not.toHaveBeenCalled()
})

it('keeps offline play available if sign-in fails', async () => {
  const { root, click, requestCredential, close } = mount()
  requestCredential.mockRejectedValueOnce(new Error('Google sign-in cancelled.'))
  click('welcome-google-sign-in')
  await vi.waitFor(() => expect(root.textContent).toContain('Google sign-in cancelled.'))
  expect(close).not.toHaveBeenCalled()
  click('welcome-play-offline')
  expect(close).toHaveBeenCalledOnce()
})

it('uses modal buttons with painted primary and secondary fallbacks, and supports retry after cancellation', async () => {
  const { root, click, requestCredential, close } = mount()
  const primary = requireFixture(root.querySelector<HTMLButtonElement>('[data-action="welcome-google-sign-in"]'))
  const secondary = requireFixture(root.querySelector<HTMLButtonElement>('[data-action="welcome-play-offline"]'))
  expect(primary.classList.contains('button-primary')).toBe(true)
  expect(primary.classList.contains('button')).toBe(true)
  expect(secondary.classList.contains('button')).toBe(true)
  expect(primary.dataset.menuActionIntent).toBe('primary')
  requestCredential.mockRejectedValueOnce(new Error('Google sign-in cancelled.'))
  click('welcome-google-sign-in')
  await vi.waitFor(() => expect(root.textContent).toContain('Google sign-in cancelled.'))
  expect(close).not.toHaveBeenCalled()
  expect(primary.disabled).toBe(false)
  expect(secondary.disabled).toBe(false)
  click('welcome-google-sign-in')
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(requestCredential).toHaveBeenCalledTimes(2)
})


it('enables private sync after welcome sign-in and inventory setup, before returning home', async () => {
  const account: CloudAccount = { userId: '1001', progress: null, trackBackupsAllowed: true }
  const signIn = vi.fn(async () => account)
  const initialize = vi.fn(async () => account)
  const client = { signIn, initialize } as unknown as CloudProgressPort
  const enable = vi.fn()
  const close = vi.fn()
  const root = createAccountWelcomeModal(client, close, enable)
  document.body.append(root)
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="welcome-google-sign-in"]')).click()
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(initialize).toHaveBeenCalledOnce()
  expect(enable).toHaveBeenCalledExactlyOnceWith('1001')
  expect(enable).toHaveBeenCalledBefore(close)
})

it('offers guest play only when available and waits for explicit consent', async () => {
  const startGuest = vi.fn(async () => undefined)
  const signIn = vi.fn()
  const close = vi.fn()
  const root = createAccountWelcomeModal({ signIn } as unknown as CloudProgressPort, close, undefined, { startGuest })
  document.body.append(root)
  expect(root.textContent).toContain('earn XP and paint on this device')
  expect(root.textContent).toContain('30 days of inactivity')
  expect(root.textContent).toContain('Offline play has no progression')
  expect(startGuest).not.toHaveBeenCalled()
  expect(signIn).not.toHaveBeenCalled()
  const guest = requireFixture(root.querySelector<HTMLButtonElement>('[data-action="welcome-start-guest"]'))
  expect(guest.classList.contains('button-primary')).toBe(true)
  guest.click()
  expect([...root.querySelectorAll('button')].every(control => control.disabled)).toBe(true)
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(startGuest).toHaveBeenCalledOnce()
  expect(signIn).not.toHaveBeenCalled()
})

it('reports a guest startup error and allows retry or offline play', async () => {
  const startGuest = vi.fn().mockRejectedValueOnce(new Error('Could not start guest play.')).mockResolvedValueOnce(undefined)
  const close = vi.fn()
  const root = createAccountWelcomeModal({} as CloudProgressPort, close, undefined, { startGuest })
  document.body.append(root)
  const guest = requireFixture(root.querySelector<HTMLButtonElement>('[data-action="welcome-start-guest"]'))
  guest.click()
  await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe('Could not start guest play.'))
  expect([...root.querySelectorAll('button')].every(control => !control.disabled)).toBe(true)
  expect(close).not.toHaveBeenCalled()
  guest.click()
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(startGuest).toHaveBeenCalledTimes(2)
})

it('requires confirmation before resetting an unavailable guest', async () => {
  const startGuest = vi.fn().mockRejectedValue(new Error('Guest expired.'))
  const forgetGuest = vi.fn(async () => undefined)
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const root = createAccountWelcomeModal({} as CloudProgressPort, vi.fn(), undefined, { startGuest, forgetGuest })
  document.body.append(root)
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="welcome-start-guest"]')).click()
  const reset = requireFixture(root.querySelector<HTMLButtonElement>('[data-action="welcome-reset-guest"]'))
  await vi.waitFor(() => expect(reset.hidden).toBe(false))
  reset.click()
  expect(forgetGuest).not.toHaveBeenCalled()
  reset.click()
  await vi.waitFor(() => expect(forgetGuest).toHaveBeenCalledOnce())
  expect(root.textContent).toContain('Guest data removed')
  confirm.mockRestore()
})
