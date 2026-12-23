import { CloudAccountSync } from '@/application/progression/cloudAccountSync'
import { afterEach, expect, it, vi } from 'vitest'
import type { KeyValueStore } from '@/application/ports/storage'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { decodeProgress } from '@/application/progression/cloudProgressWire'
import { ShopConflict } from '@/application/progression/shopClient'
import { newQuestLedger } from '@/domain/progression/quests'
import type { ShopCommand, ShopReceipt } from '@/domain/progression/shopCommand'

const operationId = 'b9333e55-ba3b-4948-90b5-0b46768f15ed'
const command: ShopCommand = { kind: 'purchase', operationId, expectedRevision: 1, offerRevision: 1,
  key: { car: 'blue', item: 'metallic' }, rate: 5, price: 200, lines: [{ color: 'gold', count: 10 }] }
const receipt: ShopReceipt = { operationId, command, timestamp: 123, spent: 200, credited: 50, balance: 3 }
const progress = { ledger: newQuestLedger(0), ownedOutfits: [], equippedOutfits: {}, legacyImported: true, revision: 1 }
const config = { revision: 1, rate: 5, nextTransitionAt: 12000, listings: [{ car: 'blue', item: 'metallic', price: 200, published: true }] }

function testStorage() {
  const data = new Map<string, string>()
  const port: KeyValueStore = {
    get: key => data.get(key) ?? null,
    set: (key, value) => { data.set(key, value); return true },
    remove: key => { data.delete(key); return true },
  }
  return { data, port }
}

async function connected(storage: KeyValueStore, transport: typeof fetch, owner = '1001') {
  const client = new CloudProgressClient('https://game.example/api', {
    requestCredential: async () => `credential-for-${owner}`, clearCredentialState: async () => undefined,
  }, transport, { shopStorage: storage, httpOptions: { maxAttempts: 1 } })
  await client.signIn()
  if (!client.shop) throw new Error('Shop client missing')
  return { client, shop: client.shop }
}

afterEach(() => vi.restoreAllMocks())

it('persists the confirmed request before sending and recovers a committed receipt after relaunch', async () => {
  const storage = testStorage()
  let savedAtSend: string[] = []
  let posted: unknown
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    const path = new URL(String(input)).pathname
    if (path.endsWith('/inventory')) return Response.json({ userId: '1001', progress })
    if (init?.method === 'POST') {
      savedAtSend = [...storage.data.values()]
      posted = JSON.parse(String(init.body))
      throw new Error('Response lost')
    }
    expect(path.endsWith(`/shop/operations/${operationId}`)).toBe(true)
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer credential-for-1001' })
    return Response.json({ receipt })
  })
  const first = await connected(storage.port, transport)
  await expect(first.shop.submit(command)).rejects.toThrow('Cloud network error')
  expect(savedAtSend.map(value => JSON.parse(value))).toEqual([{ owner: '1001', command }])
  expect(posted).toEqual(command)
  const second = await connected(storage.port, transport)
  await expect(second.shop.recover()).resolves.toEqual(receipt)
  await expect(second.shop.recover()).resolves.toBeNull()
  expect(transport.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  expect(storage.data.size).toBe(0)
})

it('replays only the saved command if no receipt has committed', async () => {
  const storage = testStorage()
  let online = false
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    if (new URL(String(input)).pathname.endsWith('/inventory')) return Response.json({ userId: '1001', progress })
    if (!online) throw new Error('Offline')
    if (init?.method === 'GET') return Response.json({ receipt: null })
    expect(JSON.parse(String(init?.body))).toEqual(command)
    return Response.json({ receipt })
  })
  const { shop } = await connected(storage.port, transport)
  await expect(shop.submit(command)).rejects.toThrow()
  online = true
  const resumed = await connected(storage.port, transport)
  await expect(resumed.shop.recover()).resolves.toEqual(receipt)
  expect(storage.data.size).toBe(0)
})

it('leaves a previous profile journal alone when another profile connects', async () => {
  const storage = testStorage()
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    const owner = new Headers(init?.headers).get('authorization') === 'Bearer credential-for-1001' ? '1001' : '1002'
    if (new URL(String(input)).pathname.endsWith('/inventory')) return Response.json({ userId: owner, progress })
    throw new Error('Offline')
  })
  const first = await connected(storage.port, transport)
  await expect(first.shop.submit(command)).rejects.toThrow()
  await first.client.signOut()
  const other = await connected(storage.port, transport, '1002')
  await expect(other.shop.recover()).resolves.toBeNull()
  const requests = transport.mock.calls.filter(([, init]) => init?.method === 'POST')
  expect(requests).toHaveLength(1)
  expect(storage.data.size).toBe(1)
})

it('clears a definitive conflict after checking for an already committed receipt', async () => {
  const storage = testStorage()
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    if (new URL(String(input)).pathname.endsWith('/inventory')) return Response.json({ userId: '1001', progress })
    if (init?.method === 'GET') return Response.json({ receipt: null })
    return Response.json({ error: 'Terms changed.' }, { status: 409 })
  })
  const { shop } = await connected(storage.port, transport)
  await expect(shop.submit(command)).rejects.toBeInstanceOf(ShopConflict)
  expect(storage.data.size).toBe(0)
  await expect(shop.recover()).resolves.toBeNull()
})

it('shares confirmation for two taps and rejects a different command while one is pending', async () => {
  const storage = testStorage()
  let complete!: (response: Response) => void
  const result = new Promise<Response>(resolve => { complete = resolve })
  const transport = vi.fn<typeof fetch>(async input => new URL(String(input)).pathname.endsWith('/inventory')
    ? Response.json({ userId: '1001', progress }) : result)
  const { shop } = await connected(storage.port, transport)
  const first = shop.submit(command)
  const second = shop.submit(command)
  const different = { ...command, operationId: 'e4efa79f-f837-4586-9e26-e3f83075dd28' }
  await expect(shop.submit(different)).rejects.toThrow('pending')
  complete(Response.json({ receipt }))
  await expect(Promise.all([first, second])).resolves.toEqual([receipt, receipt])
  expect(transport.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
})

it('refuses to send a debit when the journal cannot be stored', async () => {
  const storage = testStorage()
  storage.port.set = () => false
  const transport = vi.fn<typeof fetch>(async () => Response.json({ userId: '1001', progress }))
  const { shop } = await connected(storage.port, transport)
  await expect(shop.submit(command)).rejects.toThrow('Could not save')
  expect(transport.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(0)
})

it('checks public config and opts into linked paint sale receipts', async () => {
  const storage = testStorage()
  const sourceId = `shop:${operationId}`
  const sale = { id: `paint:${sourceId}`, kind: 'paint-transaction', schemaVersion: 1, economyVersion: 1,
    type: 'shop-sale', delta: { gold: -10 }, sequence: 2, timestamp: 123, sourceId, shopSale: { credited: 50, rate: 5 } }
  const transport = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input))
    if (url.pathname.endsWith('/inventory')) return Response.json({ userId: '1001', progress })
    if (url.pathname.endsWith('/shop')) return Response.json({ config })
    expect(Object.fromEntries(url.searchParams)).toEqual({ v: '2', before: '3' })
    return Response.json({ items: [sale] })
  })
  const { client, shop } = await connected(storage.port, transport)
  await expect(shop.getConfig()).resolves.toEqual(config)
  await expect(client.paintHistory(3)).resolves.toEqual({ items: [sale] })
  expect(decodeProgress(progress)?.shop).toEqual({ coins: 0, owned: [], equipped: {} })
  expect(decodeProgress({ ...progress, shop: { coins: -5, owned: [], equipped: {} } })).toBeUndefined()
})

it('abandons a recovery read after sign-out without replaying the debit', async () => {
  const storage = testStorage()
  let complete!: (response: Response) => void
  const delayed = new Promise<Response>(resolve => { complete = resolve })
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    if (new URL(String(input)).pathname.endsWith('/inventory')) return Response.json({ userId: '1001', progress })
    if (init?.method === 'POST') throw new Error('Offline')
    return delayed
  })
  const { client, shop } = await connected(storage.port, transport)
  await expect(shop.submit(command)).rejects.toThrow('Cloud network error')
  const pending = shop.recover()
  const interrupted = expect(pending).rejects.toThrow()
  await vi.waitFor(() => expect(transport).toHaveBeenCalledWith(expect.stringContaining(operationId), expect.anything()))
  await client.signOut()
  complete(Response.json({ receipt: null }))
  await interrupted
  expect(transport.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1)
  expect(storage.data.size).toBe(1)
})

function accountSync(setNotice = vi.fn()) {
  return new CloudAccountSync({
    cloudActivityQueue: undefined, cloudRewardQueue: undefined, personalSync: undefined, now: () => 123,
    snapshot: () => ({ mode: 'home', overlay: { type: 'none' }, cupProgress: undefined }),
    canRunAutomaticSync: () => true, isActiveSignal: () => true,
    deferLibraryRetry: vi.fn(), deferCupFinalization: vi.fn(), queueWeeklyReward: vi.fn(), setNotice,
  })
}

it.each([true, false])('recovers a saved purchase during account sync with server commit already present = %s', async committed => {
  const storage = testStorage()
  let online = false
  let revision = 1
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    if (new URL(String(input)).pathname.endsWith('/inventory')) return Response.json({ userId: '1001', progress: { ...progress, revision } })
    if (init?.method === 'GET') return Response.json({ receipt: committed ? receipt : null })
    if (!online) throw new Error('Offline')
    revision = 2
    return Response.json({ receipt })
  })
  const { client, shop } = await connected(storage.port, transport)
  await expect(shop.submit(command)).rejects.toThrow()
  online = true
  revision = committed ? 2 : 1
  transport.mockClear()
  await accountSync().synchronizeAccount(client, false, undefined, { accountOnly: true })
  expect(client.snapshot()?.progress?.revision).toBe(2)
  expect(storage.data.size).toBe(0)
  expect(transport.mock.calls.filter(([input]) => new URL(String(input)).pathname.endsWith('/inventory'))).toHaveLength(committed ? 1 : 2)
  expect(transport.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(committed ? 0 : 1)
})

it('performs only the normal inventory request during startup with no pending purchase', async () => {
  const storage = testStorage()
  const transport = vi.fn<typeof fetch>(async () => Response.json({ userId: '1001', progress }))
  const { client } = await connected(storage.port, transport)
  transport.mockClear()
  await accountSync().synchronizeAccount(client, false, undefined, { accountOnly: true })
  expect(transport.mock.calls.map(([input]) => String(input))).toEqual(['https://game.example/api/trackforge/inventory?backgrounds=1'])
})

it('keeps a pending purchase and connects the account if the receipt service is unavailable', async () => {
  const storage = testStorage()
  const transport = vi.fn<typeof fetch>(async input => {
    if (new URL(String(input)).pathname.endsWith('/inventory')) return Response.json({ userId: '1001', progress })
    throw new Error('Shop is offline')
  })
  const { client, shop } = await connected(storage.port, transport)
  await expect(shop.submit(command)).rejects.toThrow()
  const notice = vi.fn()
  await accountSync(notice).synchronizeAccount(client, false, undefined, { accountOnly: true })
  expect(notice).toHaveBeenCalledWith(expect.stringContaining('Shop recovery failed'))
  expect(storage.data.size).toBe(1)
  expect(client.snapshot()?.progress?.revision).toBe(1)
})
