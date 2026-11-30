// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { createCloudProgressPanel } from '@/ui/components/cloudProgressPanel'

afterEach(() => document.body.replaceChildren())

function mount(rememberedId: string | null) {
  let remembered = rememberedId
  const google = {
    requestCredential: vi.fn(async () => 'interactive'),
    requestAutomaticCredential: vi.fn(async () => 'automatic'),
    clearCredentialState: vi.fn(async () => undefined),
  }
  const transport = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({
    userId: 'player', progress: null, authOnly: true,
  })))
  const client = new CloudProgressClient('https://game.example/api', google, transport, true, {
    read: () => remembered,
    write: userId => { remembered = userId; return true },
    clear: () => { remembered = null; return true },
  })
  const root = createCloudProgressPanel(client, undefined)
  document.body.append(root)
  return { root, client, google, transport }
}

it('automatically reconnects returning players and exposes sign-out', async () => {
  const { root, client, google } = mount('player')
  await vi.waitFor(() => expect(root.querySelector('[data-action="cloud-sign-out"]')).not.toBeNull())
  expect(client.snapshot()?.userId).toBe('player')
  expect(google.requestAutomaticCredential).toHaveBeenCalledOnce()
  expect(google.requestCredential).not.toHaveBeenCalled()
  root.querySelector<HTMLButtonElement>('[data-action="cloud-sign-out"]')!.click()
  await vi.waitFor(() => expect(client.canRestore()).toBe(false))
  expect(root.querySelector('[data-action="cloud-reconnect"]')).toBeNull()
})

it('leaves offline players alone', () => {
  const { root, google, transport } = mount(null)
  expect(root.querySelector('[data-action="cloud-google-sign-in"]')).not.toBeNull()
  expect(google.requestAutomaticCredential).not.toHaveBeenCalled()
  expect(transport).not.toHaveBeenCalled()
})
