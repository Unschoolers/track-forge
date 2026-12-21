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

it('offers email and offline play on browser welcome without offering Google or guest accounts', () => {
  const client = {
    emailOnly: true, signIn: vi.fn(), requestEmailCode: vi.fn(), verifyEmailCode: vi.fn(),
  } as unknown as CloudProgressPort
  const close = vi.fn()
  const root = createAccountWelcomeModal(client, close, undefined, { startGuest: vi.fn() })
  const email = root.querySelector('[data-action="welcome-email-sign-in"]')
  expect(email?.getAttribute('data-menu-action-intent')).toBe('primary')
  expect(root.querySelector('[data-action="welcome-google-sign-in"]')).toBeNull()
  expect(root.querySelector('[data-action="welcome-start-guest"]')).toBeNull()
  expect(root.textContent).toMatch(/reload.*new email code/i)
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="welcome-play-offline"]')).click()
  expect(close).toHaveBeenCalledOnce()
  expect(client.requestEmailCode).not.toHaveBeenCalled()
})

it.each([true, false])('enables browser sync on welcome only when backups are allowed (%s)', async trackBackupsAllowed => {
  const account: CloudAccount = { userId: '1001', progress: null, trackBackupsAllowed, authOnly: true }
  const client = {
    emailOnly: true, requestEmailCode: vi.fn(async () => ({ challengeId: 'welcome-challenge' })),
    verifyEmailCode: vi.fn(async () => account),
  } as unknown as CloudProgressPort
  const enable = vi.fn()
  const close = vi.fn()
  const root = createAccountWelcomeModal(client, close, enable)
  document.body.append(root)
  requireFixture(root.querySelector<HTMLButtonElement>('[data-action="welcome-email-sign-in"]')).click()
  const modal = requireFixture(document.querySelector('.email-code-modal'))
  requireFixture(modal.querySelector<HTMLInputElement>('input[name="email"]')).value = 'racer@example.test'
  requireFixture(modal.querySelector('form')).requestSubmit()
  await vi.waitFor(() => expect(modal.querySelector('input[name="code"]')).not.toBeNull())
  expect(enable).not.toHaveBeenCalled()
  requireFixture(modal.querySelector<HTMLInputElement>('input[name="code"]')).value = '012345'
  requireFixture(modal.querySelector('form')).requestSubmit()
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(client.verifyEmailCode).toHaveBeenCalledExactlyOnceWith('welcome-challenge', '012345', false)
  if (trackBackupsAllowed) expect(enable).toHaveBeenCalledExactlyOnceWith('1001')
  else expect(enable).not.toHaveBeenCalled()
})

it('retries browser inventory setup for the verified account without asking for a second code', async () => {
  const account = { userId: '1001', progress: null }
  const client = {
    emailOnly: true, snapshot: vi.fn(() => account),
    requestEmailCode: vi.fn(async () => ({ challengeId: 'welcome-challenge' })),
    verifyEmailCode: vi.fn(async () => account),
    initialize: vi.fn().mockRejectedValueOnce(new Error('Temporary failure')).mockResolvedValueOnce(account),
  } as unknown as CloudProgressPort
  const close = vi.fn()
  const root = createAccountWelcomeModal(client, close)
  document.body.append(root)
  const email = requireFixture(root.querySelector<HTMLButtonElement>('[data-action="welcome-email-sign-in"]'))
  email.click()
  const modal = requireFixture(document.querySelector('.email-code-modal'))
  requireFixture(modal.querySelector<HTMLInputElement>('input[name="email"]')).value = 'racer@example.test'
  requireFixture(modal.querySelector('form')).requestSubmit()
  await vi.waitFor(() => expect(modal.querySelector('input[name="code"]')).not.toBeNull())
  requireFixture(modal.querySelector<HTMLInputElement>('input[name="code"]')).value = '012345'
  requireFixture(modal.querySelector('form')).requestSubmit()
  await vi.waitFor(() => expect(email.textContent).toBe('Retry account setup'))
  expect(modal.isConnected).toBe(false)
  email.click()
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(client.initialize).toHaveBeenCalledTimes(2)
  expect(client.verifyEmailCode).toHaveBeenCalledOnce()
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
