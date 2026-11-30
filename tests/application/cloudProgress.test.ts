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

it('authentication-only mode verifies the account without allowing inventory writes', async () => {
  const transport = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ userId: 'one', progress: null, authOnly: true })))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport, true)
  await expect(client.signIn()).resolves.toMatchObject({ userId: 'one', authOnly: true })
  expect(transport).toHaveBeenNthCalledWith(1, 'https://game.example/api/trackforge/session',
    expect.objectContaining({ method: 'GET', credentials: 'omit', headers: { Authorization: 'Bearer google-id-token' } }))
  await expect(client.initialize(newQuestLedger(0))).rejects.toThrow('disabled')
  expect(transport).toHaveBeenCalledTimes(1)
})

it('rejects an old account response after switching accounts', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply('first'))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  let complete!: (response: Response) => void
  transport.mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
  const pending = client.refresh()
  transport.mockResolvedValueOnce(reply('second'))
  await expect(client.signIn()).resolves.toMatchObject({ userId: 'second' })
  complete(reply('first'))
  await expect(pending).rejects.toThrow('Account changed')
})

const progressReply = (revision: number, userId = 'player', ownedOutfits: string[] = []) => new Response(JSON.stringify({
  userId, progress: { ledger: newQuestLedger(0), revision, ownedOutfits, legacyImported: false },
}))

it('uses the current revision for cosmetic mutations and refreshes after conflict', async () => {
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(new Response('', { status: 409 }))
  await expect(client.paint('blue', 'factory')).rejects.toThrow('Refresh')
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/paint',
    expect.objectContaining({ body: JSON.stringify({ car: 'blue', choice: 'factory', expectedRevision: 1 }) }))
  transport.mockResolvedValueOnce(progressReply(2))
  await client.refresh()
  transport.mockResolvedValueOnce(progressReply(3))
  await client.equipOutfit('blue', 'blue:default')
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/outfit',
    expect.objectContaining({ body: JSON.stringify({ car: 'blue', outfitId: 'blue:default', expectedRevision: 2 }) }))
  expect(client.snapshot()?.progress?.revision).toBe(3)
})

it('rejects lower revisions and never replaces a newer account snapshot', async () => {
  const transport = vi.fn<typeof fetch>(async () => progressReply(4))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(progressReply(2))
  await expect(client.refresh()).rejects.toThrow('Stale')
  expect(client.snapshot()?.progress?.revision).toBe(4)
  await client.signOut()
  expect(client.snapshot()).toBeUndefined()
})

it('does not accept malformed entitlement data or leak the old account during a switch', async () => {
  const transport = vi.fn<typeof fetch>(async () => progressReply(1))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(progressReply(1, 'second', ['red:default']))
  await expect(client.signIn()).rejects.toThrow('Invalid cloud inventory')
  expect(client.snapshot()).toBeUndefined()
})

it('invokes browser fetch with the global receiver in the Android authentication preview', async () => {
  const transport: typeof fetch = function (this: unknown) {
    if (this !== globalThis) throw new TypeError("Failed to execute 'fetch' on 'Window': Illegal invocation")
    return Promise.resolve(new Response(JSON.stringify({ userId: '123', progress: null, authOnly: true })))
  }
  const client = new CloudProgressClient('https://game.example/api', identity(), transport, true)
  await expect(client.signIn()).resolves.toEqual({ userId: '123', progress: null, authOnly: true })
  await expect(client.refresh()).resolves.toMatchObject({ userId: '123' })
})

const sessionReply = (userId = 'player', inventoryEnabled = false) => new Response(JSON.stringify({
  userId, progress: null, authOnly: true, ...(inventoryEnabled ? { inventoryEnabled: true } : {}),
}))

it('discovers inventory only after server authorization and preserves auth-only behavior', async () => {
  const transport = vi.fn<typeof fetch>(async () => sessionReply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport, 'discover')
  await expect(client.signIn()).resolves.toMatchObject({ authOnly: true })
  await expect(client.initialize(newQuestLedger(0))).rejects.toThrow('disabled')
  expect(transport).toHaveBeenCalledTimes(1)
  transport.mockResolvedValueOnce(sessionReply('player', true)).mockResolvedValueOnce(progressReply(3))
  await expect(client.refresh()).resolves.toMatchObject({ progress: { revision: 3 } })
  expect(transport).toHaveBeenLastCalledWith('https://game.example/api/trackforge/inventory', expect.anything())
  transport.mockResolvedValueOnce(progressReply(4))
  await expect(client.refresh()).resolves.toMatchObject({ progress: { revision: 4 } })
})

it('does not accept an inventory belonging to a different verified Google subject', async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(sessionReply('first', true)).mockResolvedValueOnce(progressReply(1, 'second'))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport, 'discover')
  await expect(client.signIn()).rejects.toThrow('Cloud account changed')
  expect(client.snapshot()).toBeUndefined()
})

it('two clients read updated inventory from the same account without overwriting local data', async () => {
  let revision = 1
  const transport: typeof fetch = async (input, init) => {
    if (String(input).endsWith('/session')) return sessionReply('player', true)
    if (String(input).endsWith('/paint')) {
      expect(JSON.parse(String(init?.body)).expectedRevision).toBe(revision)
      revision++
    }
    return progressReply(revision)
  }
  const first = new CloudProgressClient('https://game.example/api', identity(), transport, 'discover')
  const second = new CloudProgressClient('https://game.example/api', identity(), transport, 'discover')
  await first.signIn()
  await second.signIn()
  await first.paint('blue', 'factory')
  expect(second.snapshot()?.progress?.revision).toBe(1)
  await expect(second.refresh()).resolves.toMatchObject({ progress: { revision: 2 } })
})

it('keeps migration eligibility tied to the current account response', async () => {
  const transport = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ userId: 'first', progress: null, legacyImportAllowed: true })))
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await expect(client.signIn()).resolves.toMatchObject({ legacyImportAllowed: true })
  transport.mockResolvedValueOnce(reply('first'))
  expect((await client.refresh()).legacyImportAllowed).toBeUndefined()
  transport.mockResolvedValueOnce(reply('second'))
  expect((await client.signIn()).legacyImportAllowed).toBeUndefined()
})

it('reports a migration authorization failure without treating it as a network failure', async () => {
  const transport = vi.fn<typeof fetch>(async () => reply())
  const client = new CloudProgressClient('https://game.example/api', identity(), transport)
  await client.signIn()
  transport.mockResolvedValueOnce(new Response(JSON.stringify({ error: 'Legacy import is not authorized for this account.' }), { status: 403 }))
  await expect(client.initialize(newQuestLedger(0))).rejects.toThrow('Legacy import is not authorized')
  expect(client.snapshot()?.progress).toBeNull()
})
