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
