import { expect, it, vi } from 'vitest'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { newQuestLedger } from '@/domain/progression/quests'

const identity = () => ({
  requestCredential: vi.fn(async () => 'google-id-token'),
  clearCredentialState: vi.fn(async () => undefined),
})
const reply = (userId = 'player') => new Response(JSON.stringify({ userId, progress: null }), { status: 200 })

it('uses a dedicated bearer without sending ambient cookies, then imports the exact local ledger', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api/', identity(), transport)
  const ledger = newQuestLedger(0)
  await client.signIn()
  await client.initialize(ledger)
  expect(transport).toHaveBeenNthCalledWith(1, 'https://game.example/api/trackforge/inventory',
    expect.objectContaining({ method: 'GET', credentials: 'omit', headers: { Authorization: 'Bearer google-id-token' } }))
  expect(transport).toHaveBeenNthCalledWith(2, 'https://game.example/api/trackforge/initialize',
    expect.objectContaining({ method: 'POST', body: JSON.stringify({ legacy: ledger }) }))
})

it('does not silently fall back to local writes if the server fails', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(new Response('', { status: 503 }))
  await expect(client.initialize(newQuestLedger(0))).rejects.toThrow('503')
})

it('rejects stale responses after sign-out', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  let complete!: (response: Response) => void
  transport.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
  const pending = client.refresh()
  await client.signOut()
  complete(reply())
  await expect(pending).rejects.toThrow('Account changed')
  await expect(client.refresh()).rejects.toThrow('Sign in')
})
