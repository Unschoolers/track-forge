import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'
import { fixture } from './dailyFeedFixture.js'
import { expect, it } from 'vitest'
import { projectEconomy, readEconomyDay } from '../../src/progression/economyFeed.js'

const grant = { kind: 'paint-transaction', schemaVersion: 1, economyVersion: 1, type: 'quest-reward',
  timestamp: 0, sequence: 1, id: 'paint:q', sourceId: 'q', delta: { rose: 1, cyan: 3 } }

it('groups by UTC delivery day and commits days with the resumable feed position', async () => {
  const { players, store, batch, getChangeFeedIterator } = fixture([
    { kind: 'progress' }, grant, { ...grant, id: 'paint:r', earnedAt: 0, timestamp: 86400000 },
  ])
  expect((await readEconomyDay(store, '1970-01-01')).caughtUpAt).toBeNull()
  await projectEconomy(players, store)
  expect(batch.mock.calls[0][0].map(op => op.resourceBody.id)).toEqual(['1970-01-01', '1970-01-02', 'checkpoint'])
  expect(batch.mock.calls[1][0][0]).toMatchObject({ operationType: 'Replace', ifMatch: 'revision' })
  expect(getChangeFeedIterator).toHaveBeenLastCalledWith(expect.objectContaining({
    changeFeedStartFrom: expect.objectContaining({ continuationToken: 'first' }),
  }))
  expect(await readEconomyDay(store, '1970-01-02')).toMatchObject({
    transactions: 1, totalGranted: 4, percentGranted: { rose: 25, cyan: 75 }, caughtUpAt: expect.any(Number),
  })
  expect((await readEconomyDay(store, '1970-01-03')).percentGranted.rose).toBe(0)
})

it('stops on invalid ledger data without checkpointing a partial page', async () => {
  const { players, store, batch } = fixture([grant, { kind: 'paint-transaction' }])
  await expect(projectEconomy(players, store)).rejects.toThrow('Invalid paint transaction')
  expect(batch).not.toHaveBeenCalled()
})

it('retries a rejected atomic batch without double counting', async () => {
  const { players, store, batch, readNext } = fixture([grant])
  batch.mockResolvedValueOnce({ result: [{ statusCode: 424 }, { statusCode: 412 }] })
  await expect(projectEconomy(players, store)).rejects.toThrow('transaction failed')
  expect(readNext).toHaveBeenCalledTimes(1)
  readNext.mockResolvedValueOnce({ statusCode: 200, continuationToken: 'first', result: [grant] })
  await projectEconomy(players, store)
  expect((await readEconomyDay(store, '1970-01-01')).transactions).toBe(1)
})

it('combines successive pages and leaves the initial backfill visibly incomplete', async () => {
  const { players, store, readNext } = fixture([grant])
  readNext.mockResolvedValueOnce({ statusCode: 200, continuationToken: 'second', result: [{ ...grant, id: 'paint:s' }] })
    .mockResolvedValueOnce({ statusCode: 503 })
  await expect(projectEconomy(players, store)).rejects.toThrow('503')
  expect(await readEconomyDay(store, '1970-01-01')).toMatchObject({ transactions: 2, totalGranted: 8, caughtUpAt: null })
})

it('projects a claimed coin gift once on its claim date, independent of paint, cosmetic grants and retries', async () => {
  const key = 'a'.repeat(32)
  const record = { id: `gift:${key}`, key, kind: 'shop-gift', schemaVersion: 1, ttl: -1, _etag: 'etag', userId: '111',
    rewardKind: 'shop-coins', quantity: 75, issuedAt: 0, expiresAt: INBOX_RETENTION_MS }
  const claimed = { ...record, status: 'claimed', claimedAt: 86_400_000 }
  const { players, store, readNext } = fixture([{ ...record, status: 'issued' }, claimed])
  readNext.mockResolvedValueOnce({ statusCode: 200, continuationToken: 'second', result: [
    claimed, { ...claimed, userId: '222', isTest: true },
    { ...record, userId: '333', status: 'revoked', revokedAt: 1 },
    { ...claimed, userId: '444', rewardKind: 'shop-cosmetic', shopKey: { car: 'red', item: 'chrome' }, offerRevision: 2 },
  ] })
  await projectEconomy(players, store)
  expect(await readEconomyDay(store, '1970-01-01')).not.toHaveProperty('totals.shop')
  expect(await readEconomyDay(store, '1970-01-02')).toMatchObject({
    transactions: 0, totalGranted: 0, totals: { shop: { coinsGifted: 75, coinsEarned: 0, coinsSpent: 0, purchaseCount: 0 } },
  })
})

const operationId = 'b9333e55-ba3b-4948-90b5-0b46768f15ed'
const sourceId = `shop:${operationId}`
const purchase = { id: sourceId, kind: 'shop-operation', schemaVersion: 1, userId: '111',
  receipt: { operationId, timestamp: 0, credited: 50, spent: 200, balance: 3, command: {
    operationId, kind: 'purchase', expectedRevision: 1, offerRevision: 1, rate: 5, price: 200,
    key: { car: 'blue', item: 'metallic' }, lines: [{ color: 'gold', count: 10 }],
  } } }
const debit = { ...grant, id: `paint:${sourceId}`, sourceId, userId: '111', type: 'shop-sale', sequence: 2,
  delta: { gold: -10 }, shopSale: { rate: 5, credited: 50 } }

it('deduplicates Shop operations and linked paint debits across pages without changing the paint grant distribution', async () => {
  const { players, store, readNext, batch } = fixture([grant, purchase, debit, purchase])
  readNext.mockResolvedValueOnce({ statusCode: 200, continuationToken: 'second',
    result: [purchase, debit, { ...purchase, userId: '222' }, { ...purchase, userId: '333', isTest: true },
      { ...debit, userId: '333', isTest: true }, { ...grant, kind: 'reward-provenance', isTest: true }] })
  await projectEconomy(players, store)
  const report = await readEconomyDay(store, '1970-01-01')
  expect(report).toMatchObject({
    transactions: 1, totalGranted: 4, percentGranted: { rose: 25, cyan: 75 },
    totals: { shop: { coinsEarned: 100, coinsSpent: 400, sales: 0, purchaseCount: 2, fundedPurchases: 2,
      receiptCans: { gold: 20 }, debitedCans: { gold: 10 }, purchases: { blue: { metallic: 2 } }, debitReceipts: 1 } },
  })
  const writes = batch.mock.calls.flatMap(([ops]) => ops).filter(op => op.resourceBody.id.startsWith('shop-event:'))
  expect(writes).toHaveLength(3)
  expect(writes.every(op => /^shop-event:[a-f0-9]{64}$/.test(op.resourceBody.id))).toBe(true)
})

it('does not commit an event marker when its Shop receipt is malformed', async () => {
  const { players, store, batch } = fixture([grant, { ...purchase, id: 'shop:bad-id' }])
  await expect(projectEconomy(players, store)).rejects.toThrow('Invalid Shop operation')
  expect(batch).not.toHaveBeenCalled()
})

const DAY_MS = 86_400_000

function paintDays(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    ...grant, userId: '111', id: `paint:overflow:${index}`, sourceId: `overflow:${index}`,
    sequence: index + 1, timestamp: index * DAY_MS,
  }))
}

it('accepts a page larger than the requested hint in one batch when it fits', async () => {
  const changes = paintDays(45).map(change => ({ ...change, timestamp: 0 }))
  const { players, store, batch } = fixture(changes)
  await projectEconomy(players, store)
  expect(batch.mock.calls[0]?.[0]).toHaveLength(2)
  expect(await readEconomyDay(store, '1970-01-01')).toMatchObject({ transactions: 45, totalGranted: 180 })
})

it('resumes oversized pages after a persisted chunk and preserves paint totals across changed feed boundaries', async () => {
  const events = paintDays(120)
  const { players, store, batch, readNext } = fixture(events)
  const persist = batch.getMockImplementation()
  if (!persist) throw new Error('Missing successful analytics batch fixture.')
  batch.mockImplementationOnce(persist).mockResolvedValueOnce({ result: [{ statusCode: 412 }] })
  readNext.mockResolvedValueOnce({ statusCode: 200, continuationToken: 'first', result: events })
  await expect(projectEconomy(players, store)).rejects.toThrow('transaction failed')

  const partial = batch.mock.calls[0]?.[0].at(-1)?.resourceBody
  expect(partial).toMatchObject({ id: 'checkpoint', pendingOverflow: true, hasOverflowMarkers: true, caughtUpAt: null })
  expect(partial).not.toHaveProperty('token')
  expect(await readEconomyDay(store, '1970-01-01')).toMatchObject({ transactions: 1, totalGranted: 4, caughtUpAt: null })

  // The provider can return a different set while resuming and can surface
  // earlier marked events again after the projection advances its cursor.
  readNext.mockResolvedValueOnce({ statusCode: 200, continuationToken: 'reshaped-first', result: events.slice(20, 70) })
    .mockResolvedValueOnce({ statusCode: 200, continuationToken: 'reshaped-second',
      result: [...events.slice(0, 20), ...events.slice(49)] })
  await projectEconomy(players, store)

  const days = await Promise.all(events.map(event => readEconomyDay(store, new Date(event.timestamp).toISOString().slice(0, 10))))
  expect(days).toHaveLength(120)
  expect(days.every(day => day.transactions === 1 && day.totalGranted === 4 && day.caughtUpAt !== null)).toBe(true)
  expect(batch.mock.calls.every(([operations]) => operations.length <= 100)).toBe(true)
})
