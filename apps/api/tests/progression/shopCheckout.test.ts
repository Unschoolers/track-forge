import { COMMUNITY_POLICY_VERSION } from '../../../../src/domain/community/publicContentPolicy.js'
import type { OperationInput } from '@azure/cosmos'
import { beforeEach, expect, it, vi } from 'vitest'
import { decodePaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { createPaintInventory } from '../../../../src/domain/progression/carPaint.js'
import type { ShopCommand } from '../../../../src/domain/progression/shopCommand.js'
import { DEFAULT_SHOP_CONFIG } from '../../../../src/domain/progression/shopOffers.js'
import { acceptCommunityPolicy, createProgress, equipPaint, publicProgress } from '../../src/progression/progress.js'
import { changeProgress, inspectPaintWallet, listPaintTransactions, readProgress } from '../../src/progression/repository.js'
import { commitShopOperation, readShopOperation } from '../../src/progression/shopStore.js'

type Row = { id: string; userId: string; _etag?: string; [key: string]: unknown }

const storage = vi.hoisted(() => ({
  rows: new Map<string, Row>(),
  beforeBatch: undefined as (() => void) | undefined,
  loseResponse: false,
  staleReceiptRead: false,
  staleProgressRead: false,
  failObservation: false,
  revision: 0,
  config: vi.fn(),
}))

function item(id: string, userId: string) {
  return {
    read: async (options?: { sessionToken?: string }) => {
      if (storage.staleProgressRead && id === 'progress') return { resource: undefined }
      if (storage.staleReceiptRead && id.startsWith('shop:') && options?.sessionToken !== 'synthetic-stable')
        throw Object.assign(new Error('Receipt replica is behind'), { code: 404 })
      return { resource: structuredClone(storage.rows.get(`${userId}:${id}`)) }
    },
    replace: async (row: Row, options: { accessCondition: { condition: string } }) => {
      if (storage.rows.get(`${userId}:${id}`)?._etag !== options.accessCondition.condition) throw new Error('Progress ETag mismatch')
      storage.rows.set(`${userId}:${id}`, { ...structuredClone(row), _etag: String(++storage.revision) })
    },
  }
}

function rejectedOperation(operation: OperationInput, userId: string): number | undefined {
  if (operation.operationType === 'Create') {
    const row = operation.resourceBody as Row
    if (row.userId !== userId) throw new Error('Wrong partition')
    if (storage.rows.has(`${userId}:${row.id}`)) return 409
  } else {
    const row = storage.rows.get(`${userId}:${operation.id}`)
    if (!row || !('ifMatch' in operation) || row._etag !== operation.ifMatch) return 412
  }
}

function changedRow(operation: OperationInput, userId: string): Row {
  if (operation.operationType === 'Create' || operation.operationType === 'Replace') return operation.resourceBody as Row
  if (operation.operationType !== 'Patch') throw new Error('Unexpected shop batch operation')
  const row = storage.rows.get(`${userId}:${operation.id}`)
  if (row?.state !== 'active') throw new Error('Invalid guest activity update')
  const patch = operation.resourceBody as { operations: { value: number }[] }
  return { ...row, lastActiveAt: patch.operations[0]?.value }
}

async function batch(operations: OperationInput[], userId: string) {
  const first = operations[0]
  if (first?.operationType === 'Create' && (first.resourceBody as Row).kind === 'session-observation') {
    if (storage.failObservation) throw new Error('Partition observation unavailable')
    return { result: [{ statusCode: 201 }, { statusCode: 204 }], headers: { 'x-ms-session-token': 'synthetic-stable' } }
  }
  storage.beforeBatch?.()
  const rejected = operations.map(operation => rejectedOperation(operation, userId))
  if (rejected.some(Boolean)) return { result: rejected.map(statusCode => ({ statusCode: statusCode ?? 424 })) }
  for (const operation of operations) {
    const row = changedRow(operation, userId)
    storage.rows.set(`${userId}:${row.id}`, { ...structuredClone(row), _etag: String(++storage.revision) })
  }
  if (storage.loseResponse) throw new Error('Response lost after commit')
  return { result: operations.map(() => ({ statusCode: 200 })) }
}

function query(spec: { query: string; parameters: { name: string; value: unknown }[] }, options: { partitionKey: string }) {
  const before = Number(spec.parameters.find(entry => entry.name === '@before')?.value)
  const excluded = spec.parameters.find(entry => entry.name === '@excludedType')?.value
  return {
    fetchAll: async () => ({ resources: [...storage.rows.values()]
      .filter(row => row.userId === options.partitionKey && row.kind === 'paint-transaction' && row.type !== excluded && Number(row.sequence) < before)
      .sort((a, b) => Number(b.sequence) - Number(a.sequence))
      .slice(0, Number(/SELECT TOP (\d+)/.exec(spec.query)?.[1])) }),
  }
}

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: () => ({ item, items: { batch, query } }),
}))
vi.mock('../../src/admin/shopConfig.js', () => ({ readCheckoutConfig: storage.config }))

const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const now = Date.UTC(2026, 11, 22)
const firstId = 'b9333e55-ba3b-4948-90b5-0b46768f15ed'
const secondId = 'e4efa79f-f837-4586-9e26-e3f83075dd28'
const userId = '111'
const guestId = 'guest_0123456789abcdef0123456789abcdef'

function seedGuest(coins: number): void {
  seed(coins, false, guestId)
  storage.rows.set(`${guestId}:guest-identity`, { id: 'guest-identity', userId: guestId, kind: 'guest',
    state: 'active', lastActiveAt: now - 1000, _etag: 'guest-active' })
}

function seed(coins: number, locked = false, owner = userId, trackTiming = false): void {
  const progress = createProgress(owner, now, { version: 3, balance: 30, inventory: { ...createPaintInventory(), gold: 30 } })
  const current = locked ? progress : equipPaint(progress, { car: 'red', choice: 'gold' })
  storage.rows.set(`${owner}:progress`, { ...current, _etag: 'initial', shop: { coins, owned: [], equipped: {} },
    ...(trackTiming ? { shopTiming: {} } : {}) })
}

function buy(coins: number, operationId = firstId): ShopCommand {
  return {
    kind: 'purchase', operationId, expectedRevision: 1, offerRevision: DEFAULT_SHOP_CONFIG.revision,
    rate: 5, price: 200, key: { car: 'blue', item: 'metallic' }, lines: coins >= 200 ? [] : [{ color: 'gold', count: 10 }],
  }
}

function sale(expectedRevision: number): ShopCommand {
  return { kind: 'sale', operationId: firstId, expectedRevision, offerRevision: DEFAULT_SHOP_CONFIG.revision, rate: 5, lines: [{ color: 'gold', count: 15 }] }
}

beforeEach(() => {
  storage.rows.clear()
  storage.beforeBatch = undefined
  storage.loseResponse = false
  storage.staleReceiptRead = false
  storage.staleProgressRead = false
  storage.failObservation = false
  storage.config.mockReset().mockResolvedValue({
    ...DEFAULT_SHOP_CONFIG,
    listings: DEFAULT_SHOP_CONFIG.listings.map(listing => ({ ...listing, published: true })),
  })
})

it.each([[150, 0, 5], [153, 3, 5], [200, 0, 15]])('settles %i coins with exact paint debits and %i change', async (coins, change, remainingGold) => {
  seed(coins)
  const receipt = await commitShopOperation(config, userId, buy(coins), now)
  expect(receipt).toMatchObject({ spent: 200, credited: coins === 200 ? 0 : 50, balance: change })
  const progress = await readProgress(config, userId)
  expect(progress?.shop).toEqual({ coins: change, owned: [{ car: 'blue', item: 'metallic' }], equipped: {} })
  expect(progress?.ledger).toMatchObject({ inventory: { gold: remainingGold }, balance: remainingGold })
  if (coins !== 200) {
    const page = await listPaintTransactions(config, userId, now, undefined, 2)
    expect(page.items[0]).toMatchObject({ type: 'shop-sale', delta: { gold: -10 }, sourceId: `shop:${firstId}`, shopSale: { credited: 50, rate: 5 } })
    expect(await inspectPaintWallet(config, userId)).toMatchObject({ complete: true, matches: true })
    expect(decodePaintTransaction({ ...page.items[0], shopSale: { credited: 49, rate: 5 } })).toBeNull()
    expect(decodePaintTransaction({ ...page.items[0], delta: { cyan: -10 } })).toBeNull()
  }
})

it('preserves both balances on a confirmed quantity that cannot cover the price', async () => {
  seed(149)
  await expect(commitShopOperation(config, userId, buy(149), now)).rejects.toMatchObject({ status: 409 })
  expect(await readProgress(config, userId)).toMatchObject({ revision: 1, shop: { coins: 149 }, ledger: { inventory: { gold: 15 } } })
  expect(await readShopOperation(config, userId, firstId)).toBeNull()
})

it('credits 75 coins only after the 15-can paint unlock and retains prior history for older clients', async () => {
  seed(0, true)
  await expect(commitShopOperation(config, userId, sale(1), now)).rejects.toMatchObject({ status: 409 })
  const unlocked = await changeProgress(config, userId, current => equipPaint(current, { car: 'red', choice: 'gold' }), undefined, now)
  const receipt = await commitShopOperation(config, userId, sale(unlocked.revision), now)
  expect(receipt).toMatchObject({ spent: 0, credited: 75, balance: 75 })
  expect((await readProgress(config, userId))?.ledger.balance).toBe(0)
  expect((await listPaintTransactions(config, userId, now)).items.map(tx => tx.type)).toEqual(['paint-purchase', 'opening-balance'])
  expect((await listPaintTransactions(config, userId, now, undefined, 2)).items.map(tx => tx.type)).toEqual(['shop-sale', 'paint-purchase', 'opening-balance'])
})

it('honors the committed receipt after a lost response and a rate change', async () => {
  seed(153)
  storage.loseResponse = true
  await expect(commitShopOperation(config, userId, buy(153), now)).rejects.toThrow('Response lost after commit')
  storage.loseResponse = false
  storage.config.mockRejectedValue(new Error('Current terms unavailable'))
  const recovered = await commitShopOperation(config, userId, buy(153), now + 1)
  expect(recovered).toMatchObject({ operationId: firstId, spent: 200, credited: 50, balance: 3 })
  expect(await readShopOperation(config, userId, firstId)).toEqual(recovered)
  expect(await readShopOperation(config, '222', firstId)).toBeNull()
  await expect(commitShopOperation(config, userId, { ...buy(153), expectedRevision: 2 }, now)).rejects.toMatchObject({ status: 409 })
  expect((await readProgress(config, userId))?.ledger.inventory.gold).toBe(5)
})

it('recovers a committed operation when an unfenced receipt read would return 404', async () => {
  seed(153)
  storage.loseResponse = true
  await expect(commitShopOperation(config, userId, buy(153), now)).rejects.toThrow('Response lost after commit')
  storage.loseResponse = false
  storage.staleReceiptRead = true
  expect(await readProgress(config, userId)).toMatchObject({ revision: 2 })
  storage.config.mockReset().mockRejectedValue(new Error('Current terms unavailable'))

  const recovered = await readShopOperation(config, userId, firstId)
  expect(recovered).toMatchObject({ operationId: firstId, balance: 3 })
  expect(await commitShopOperation(config, userId, buy(153), now + 1)).toEqual(recovered)
  expect(storage.config).not.toHaveBeenCalled()
  expect(await readProgress(config, userId)).toMatchObject({ revision: 2, ledger: { inventory: { gold: 5 } }, shop: { coins: 3 } })
})

it('settles one operation when concurrent tries share an ID and receipt replicas are behind', async () => {
  seed(153)
  storage.staleReceiptRead = true
  const [first, second] = await Promise.all([
    commitShopOperation(config, userId, buy(153), now),
    commitShopOperation(config, userId, buy(153), now + 1),
  ])
  expect(first).toEqual(second)
  expect(await readProgress(config, userId)).toMatchObject({ revision: 2, ledger: { inventory: { gold: 5 } }, shop: { coins: 3 } })
})

it('keeps a receipt outcome indeterminate when a fresh partition read is unavailable', async () => {
  seed(153)
  await commitShopOperation(config, userId, buy(153), now)
  storage.failObservation = true
  await expect(readShopOperation(config, userId, firstId)).rejects.toThrow('Partition observation unavailable')
  await expect(commitShopOperation(config, userId, buy(153), now + 1)).rejects.toThrow('Partition observation unavailable')
  expect(await readProgress(config, userId)).toMatchObject({ revision: 2, ledger: { inventory: { gold: 5 } }, shop: { coins: 3 } })
})

it('keeps reconciliation pending when a receipt exists but progress is unavailable', async () => {
  seed(153)
  await commitShopOperation(config, userId, buy(153), now)
  storage.staleProgressRead = true
  await expect(readShopOperation(config, userId, firstId)).rejects.toThrow('Shop progress unavailable for stored receipt.')
  await expect(commitShopOperation(config, userId, buy(153), now + 1)).rejects.toThrow('Shop progress unavailable for stored receipt.')
  storage.staleProgressRead = false
  expect(await readProgress(config, userId)).toMatchObject({ revision: 2, shop: { coins: 3 } })
})

it('rejects the other checkout after one concurrent checkout commits', async () => {
  seed(153)
  const commands = [buy(153), buy(153, secondId)]
  const outcomes = await Promise.allSettled(commands.map(command => commitShopOperation(config, userId, command, now)))
  expect(outcomes.filter(outcome => outcome.status === 'fulfilled')).toHaveLength(1)
  const loser = outcomes.find(outcome => outcome.status === 'rejected')
  expect(loser).toMatchObject({ reason: { status: 409 } })
  expect(await readProgress(config, userId)).toMatchObject({ revision: 2, ledger: { inventory: { gold: 5 } }, shop: { coins: 3 } })
})

it('rejects a debit when account deletion starts during the batch', async () => {
  seed(153)
  storage.beforeBatch = () => {
    storage.beforeBatch = undefined
    const row = storage.rows.get(`${userId}:progress`)
    if (!row) throw new Error('Expected progress')
    storage.rows.set(`${userId}:progress`, { ...row, _etag: 'deleting', accountDeletionRequestedAt: now })
  }
  await expect(commitShopOperation(config, userId, buy(153), now)).rejects.toMatchObject({ status: 410 })
  expect((await readProgress(config, userId))?.ledger.inventory.gold).toBe(15)
  expect(storage.rows.has(`${userId}:shop:${firstId}`)).toBe(false)
})

it('keeps the shop and legacy paint selection through unrelated progress writes', async () => {
  seed(153)
  const before = await readProgress(config, userId)
  await commitShopOperation(config, userId, buy(153), now)
  const updated = await changeProgress(config, userId, current => acceptCommunityPolicy(current, COMMUNITY_POLICY_VERSION, now), undefined, now)
  expect(updated.ledger.paintGarage).toEqual(before?.ledger.paintGarage)
  expect(publicProgress(updated).shop).toEqual({ coins: 3, owned: [{ car: 'blue', item: 'metallic' }], equipped: {} })
})

it('decodes a pre-shop record as empty and rejects malformed wallets', async () => {
  const progress = createProgress(userId, now)
  storage.rows.set(`${userId}:progress`, { ...progress, _etag: 'legacy' })
  const read = await readProgress(config, userId)
  expect(read && publicProgress(read).shop).toEqual({ coins: 0, owned: [], equipped: {} })
  storage.rows.set(`${userId}:progress`, { ...progress, _etag: 'malformed', shop: { coins: -1, owned: [], equipped: {} } })
  await expect(readProgress(config, userId)).rejects.toThrow('Invalid shop wallet')
})

it('fences an admitted guest checkout when its identity starts expiring', async () => {
  seedGuest(153)
  storage.beforeBatch = () => {
    storage.beforeBatch = undefined
    const key = `${guestId}:guest-identity`
    const identity = storage.rows.get(key)
    if (!identity) throw new Error('Expected active guest')
    storage.rows.set(key, { ...identity, _etag: 'purging', state: 'purging' })
  }
  await expect(commitShopOperation(config, guestId, buy(153), now)).rejects.toMatchObject({ status: 401 })
  expect((await readProgress(config, guestId))?.shop?.coins).toBe(153)
  expect(storage.rows.has(`${guestId}:shop:${firstId}`)).toBe(false)
})

it('records equipment separately on the eligible guest wallet', async () => {
  seedGuest(200)
  await commitShopOperation(config, guestId, buy(200), now)
  const equip = await commitShopOperation(config, guestId, {
    kind: 'equip', operationId: secondId, expectedRevision: 2, car: 'blue', equipment: { finish: 'metallic' },
  }, now + 1)
  expect(equip).toMatchObject({ credited: 0, spent: 0, balance: 0 })
  expect((await readProgress(config, guestId))?.shop?.equipped).toEqual({ blue: { finish: 'metallic' } })
  expect(storage.rows.get(`${guestId}:guest-identity`)?.lastActiveAt).toBe(now + 1)
})

it.each([
  [{ price: 1 }, 409],
  [{ expectedRevision: 2 }, 409],
  [{ lines: [{ color: 'gold', count: -10 }] }, 400],
  [{ lines: [{ color: 'gold', count: 9.5 }] }, 400],
  [{ lines: [{ color: 'gold', count: Number.MAX_SAFE_INTEGER + 1 }] }, 400],
  [{ userId: '222' }, 400],
  [{ runId: 'test-only' }, 400],
])('rejects forged or stale checkout fields %j', async (fields, status) => {
  seed(153)
  await expect(commitShopOperation(config, userId, { ...buy(153), ...fields }, now)).rejects.toMatchObject({ status })
  expect(await readProgress(config, userId)).toMatchObject({ revision: 1, shop: { coins: 153 }, ledger: { inventory: { gold: 15 } } })
})

it('atomically records a combined sale and purchase at zero elapsed time, once per receipt', async () => {
  seed(153, false, userId, true)
  storage.loseResponse = true
  await expect(commitShopOperation(config, userId, buy(153), now)).rejects.toThrow('Response lost after commit')
  storage.loseResponse = false
  await expect(commitShopOperation(config, userId, buy(153), now + 10)).resolves.toMatchObject({ timestamp: now })
  const before = await readProgress(config, userId)
  expect(before?.shopTiming).toEqual({ firstSrSaleAt: now, firstPurchaseAt: now })
  const updated = await changeProgress(config, userId, current => ({
    ...acceptCommunityPolicy(current, COMMUNITY_POLICY_VERSION, now), shopTiming: {},
  }), undefined, now)
  expect(updated.shopTiming).toEqual(before?.shopTiming)
  expect(publicProgress(updated)).not.toHaveProperty('shopTiming')
})

it('keeps the first observed sale and first paid purchase timestamps separate', async () => {
  seed(200, false, userId, true)
  await commitShopOperation(config, userId, sale(1), now)
  await commitShopOperation(config, userId, { ...buy(275, secondId), expectedRevision: 2 }, now + 3600_000)
  expect((await readProgress(config, userId))?.shopTiming).toEqual({ firstSrSaleAt: now, firstPurchaseAt: now + 3600_000 })
})

it('keeps a gift-funded first purchase earlier than its first SR sale and leaves earlier wallets unclassified', async () => {
  seed(200, false, userId, true)
  await commitShopOperation(config, userId, buy(200), now)
  await commitShopOperation(config, userId, { ...sale(2), operationId: secondId }, now + 10)
  expect((await readProgress(config, userId))?.shopTiming).toEqual({ firstPurchaseAt: now, firstSrSaleAt: now + 10 })

  const old = '222'
  seed(153, false, old)
  await commitShopOperation(config, old, buy(153), now)
  expect((await readProgress(config, old))?.shopTiming).toBeUndefined()
})

it('retains a modern trail purchase and equip when the same account uses a legacy device', async () => {
  seed(200)
  const purchase = { ...buy(200), key: { car: 'blue', item: 'lightTrails' } }
  await expect(commitShopOperation(config, userId, purchase, now, false)).rejects.toMatchObject({ status: 400 })
  await expect(commitShopOperation(config, userId, purchase, now, true)).resolves.toMatchObject({ balance: 0, spent: 200 })
  await commitShopOperation(config, userId, {
    kind: 'equip', operationId: secondId, expectedRevision: 2, car: 'blue', equipment: { lightTrails: 'gold' },
  }, now + 1, true)
  const legacyEquip: ShopCommand = {
    kind: 'equip', operationId: 'e7a29dbc-111d-4ab2-95c3-1095b801a8d5', expectedRevision: 3, car: 'blue', equipment: {},
  }
  const receipt = await commitShopOperation(config, userId, legacyEquip, now + 2, false)
  expect(receipt.command).toEqual(legacyEquip)
  await expect(readShopOperation(config, userId, firstId, false)).rejects.toMatchObject({ status: 426 })
  await expect(readShopOperation(config, userId, secondId, false)).rejects.toMatchObject({ status: 426 })
  await expect(readShopOperation(config, userId, firstId, true)).resolves.toMatchObject({ command: purchase })
  await expect(readShopOperation(config, userId, legacyEquip.operationId, false)).resolves.toEqual(receipt)
  await expect(commitShopOperation(config, userId, legacyEquip, now + 3, false)).resolves.toEqual(receipt)
  const progress = await readProgress(config, userId)
  expect(progress?.shop?.equipped.blue?.lightTrails).toBe('gold')
  for (const supportsBackgrounds of [false, true]) {
    expect(progress && publicProgress(progress, undefined, supportsBackgrounds, false).shop)
      .toEqual({ coins: 0, owned: [], equipped: { blue: {} } })
    expect(progress && publicProgress(progress, undefined, supportsBackgrounds, true).shop).toEqual(progress?.shop)
  }
})
