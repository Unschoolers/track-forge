// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { createAccountWelcomeModal } from '@/ui/modals/accountWelcomeModal'

afterEach(() => document.body.replaceChildren())

function mount() {
  const requestCredential = vi.fn(async () => 'token')
  const transport = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
    userId: 'player', progress: null, authOnly: true,
  })))
  const client = new CloudProgressClient('https://game.example/api', {
    requestCredential, clearCredentialState: vi.fn(async () => undefined),
  }, transport, true)
  const close = vi.fn()
  const root = createAccountWelcomeModal(client, close)
  document.body.append(root)
  const click = (action: string) => root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)!.click()
  return { root, requestCredential, transport, close, click }
}

it('does not request credentials or contact the API until the player opts in', () => {
  const { click, requestCredential, transport, close } = mount()
  click('welcome-play-offline')
  expect(close).toHaveBeenCalledOnce()
  expect(requestCredential).not.toHaveBeenCalled()
  expect(transport).not.toHaveBeenCalled()
})

it('continues after successful Google authentication', async () => {
  const { click, requestCredential, close } = mount()
  click('welcome-google-sign-in')
  await vi.waitFor(() => expect(close).toHaveBeenCalledOnce())
  expect(requestCredential).toHaveBeenCalledOnce()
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
