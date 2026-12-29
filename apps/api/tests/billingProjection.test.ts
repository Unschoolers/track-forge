import { expect, it, vi } from 'vitest'
import { fixture } from './progression/dailyFeedFixture.js'
import { paymentReport, projectBilling, projectConversion } from '../src/billing/projection.js'
import { paidSeason } from '../src/billing/catalog.js'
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

it('queries billing windows by indexed ID within the billing and economy partitions', async () => {
  const query = vi.fn(() => ({ fetchAll: async () => ({ resources: [] }) }))
  const item = vi.fn(() => ({ read: async () => ({ resource: undefined }) }))
  const store = new CosmosClient({ endpoint: 'https://fixture.documents.azure.com', key: 'fixture' }).database('tests').container('projection')
  Object.assign(store.items, { query })
  Object.assign(store, { item })
  const report = await paymentReport(store, Date.parse('2026-12-18'), 1)
  const expectedQuery = {
    query: 'SELECT c.id, c.totals, c.caughtUpAt FROM c WHERE ARRAY_CONTAINS(@ids, c.id)',
    parameters: [{ name: '@ids', value: ['checkpoint', '2026-12-18'] }],
  }
  expect(query).toHaveBeenCalledTimes(2)
  expect(query).toHaveBeenCalledWith(expectedQuery, { partitionKey: 'billing-daily-v1' })
  expect(query).toHaveBeenCalledWith(expectedQuery, { partitionKey: 'economy-daily-v1' })
  expect(item).toHaveBeenCalledWith('conversion', 'billing-daily-v1')
  expect(report.trend).toEqual([{ date: '2026-12-18', sales: [], coins: 0, passes: 0, earned: 0, spent: 0 }])
})
