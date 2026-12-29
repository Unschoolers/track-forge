import { expect, it, vi } from 'vitest'
import { fixture } from './progression/dailyFeedFixture.js'
import { paymentReport, projectBilling, projectConversion } from '../src/billing/projection.js'
import { paidSeason } from '../src/billing/catalog.js'
import { OWNER_TEST_PRODUCT_ID } from '../src/billing/ownerTrial.js'
import { CosmosClient } from '@azure/cosmos'

vi.mock('../src/billing/catalog.js', () => ({ paidSeason: vi.fn() }))

const receipt = { kind: 'billing-receipt', schemaVersion: 1, id: `billing:stripe:${'a'.repeat(64)}`, userId: '123',
  productId: 'pack', provider: 'stripe', amountMinor: 199, currency: 'cad', coins: 100, grantedAt: 0 }
const seasonId = 'd385a48f-5bc8-402e-9bda-38d13a8dcc18'

it('projects gross by product and currency once per immutable receipt across replayed pages', async () => {
  const us = { ...receipt, currency: 'usd', id: receipt.id.replace(/a+$/, 'b'.repeat(64)) }
  const play = { ...receipt, productId: 'premium', provider: 'play', id: `billing:play:${'c'.repeat(64)}`,
    coins: undefined, seasonId, amountMinor: undefined, currency: undefined }
  const { store, players, readNext, batch } = fixture([receipt, receipt, us, play, { kind: 'billing-order', status: 'delivered' }])
  readNext.mockResolvedValueOnce({ statusCode: 200, continuationToken: 'more', result: [us, receipt] })
  await projectBilling(players, store)
  expect(batch.mock.calls[0][0].find(op => op.resourceBody.id === '1970-01-01')?.resourceBody).toMatchObject({ id: '1970-01-01', transactions: 3, totals: {
    coins: 200, passes: 1, sales: [
      { currency: 'CAD', amountMinor: 199, count: 1 }, { currency: 'USD', amountMinor: 199, count: 1 },
      { provider: 'play', currency: null, count: 1 },
    ],
  } })
  expect(batch.mock.calls[1][0]).toHaveLength(1)
})

it.each([{ amountMinor: -1 }, { coins: 0 }, { currency: '??' }, { seasonId }, { id: 'billing:stripe:bad' }])(
  'does not checkpoint corrupted financial data %o', async invalid => {
    const { store, players, batch } = fixture([{ ...receipt, ...invalid }])
    await expect(projectBilling(players, store)).rejects.toThrow('Invalid billing')
    expect(batch).not.toHaveBeenCalled()
  })

it('calculates conversion from enrolled players and distinct receipt owners, excluding deleted accounts', async () => {
  vi.mocked(paidSeason).mockReturnValue(true)
  const rows = [['123', '321'], ['123', '123', '777']]
  const query = () => {
    const resources = rows.shift()?.map(userId => ({ userId, seasonId }))
    let more = true
    return { hasMoreResults: () => more, fetchNext: async () => { more = false; return { resources } } }
  }
  const upsert = vi.fn()
  const target = new CosmosClient({ endpoint: 'https://fixture.documents.azure.com', key: 'fixture' }).database('tests').container('projection')
  Object.assign(target.items, { query, upsert })
  await projectConversion(target, target, 1234)
  expect(upsert).toHaveBeenCalledWith({ id: 'conversion', projection: 'billing-daily-v1', asOf: 1234,
    seasons: [{ seasonId, buyers: 1, enrolled: 2 }] })
})

it.each([
  { ownerTest: false, partition: 'billing-daily-v1', productId: receipt.productId, amountMinor: receipt.amountMinor, coins: receipt.coins },
  { ownerTest: true, partition: 'billing-owner-test-daily-v1', productId: OWNER_TEST_PRODUCT_ID, amountMinor: 499, coins: 100 },
])('isolates immutable sales and markers in $partition', async ({ ownerTest, partition, productId, amountMinor, coins }) => {
  const trial = { ...receipt, id: `billing:stripe:${'d'.repeat(64)}`, productId: OWNER_TEST_PRODUCT_ID, amountMinor: 499 }
  const { store, players, batch, readNext } = fixture([receipt, trial, trial, receipt])
  readNext.mockResolvedValueOnce({ statusCode: 200, continuationToken: 'replay', result: [receipt, trial] })
  await projectBilling(players, store, ownerTest)
  const [operations, savedPartition] = batch.mock.calls[0]
  expect(savedPartition).toBe(partition)
  expect(operations.find(op => op.resourceBody.id === '1970-01-01')?.resourceBody).toMatchObject({
    projection: partition, transactions: 1, totals: { coins, passes: 0, sales: [{ productId, amountMinor, count: 1 }] },
  })
  expect(operations.map(op => op.resourceBody.id)).toEqual([
    ownerTest ? trial.id : receipt.id, '1970-01-01', 'checkpoint',
  ])
  expect(batch.mock.calls[1][0]).toHaveLength(1)
})

it('reads only owner test sales and omits production economy and conversion', async () => {
  const asOf = 1000
  const query = vi.fn((_query: unknown, options: { partitionKey: string }) => {
    expect(options.partitionKey).toBe('billing-owner-test-daily-v1')
    return { fetchAll: async () => ({ resources: [
      { id: 'checkpoint', caughtUpAt: asOf },
      { id: '1970-01-01', totals: { coins: 100, passes: 0, sales: [
        { provider: 'stripe', productId: OWNER_TEST_PRODUCT_ID, amountMinor: 499, currency: 'CAD', count: 1 },
      ] } },
    ] }) }
  })
  const item = vi.fn(() => { throw new Error('Unexpected conversion read.') })
  const target = new CosmosClient({ endpoint: 'https://fixture.documents.azure.com', key: 'fixture' }).database('tests').container('projection')
  Object.assign(target.items, { query })
  Object.assign(target, { item })
  await expect(paymentReport(target, 0, 1, true)).resolves.toMatchObject({
    trend: [{ date: '1970-01-01', coins: 100, passes: 0, earned: 0, spent: 0,
      sales: [{ productId: OWNER_TEST_PRODUCT_ID, amountMinor: 499 }] }],
    conversion: { seasons: [], asOf: null }, billingAt: asOf, economyAt: asOf,
  })
  expect(query).toHaveBeenCalledTimes(1)
  expect(item).not.toHaveBeenCalled()
})
