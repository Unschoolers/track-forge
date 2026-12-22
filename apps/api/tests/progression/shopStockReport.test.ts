import type { Container } from '@azure/cosmos'
import { expect, it, vi } from 'vitest'
import { createPaintInventory, paintOwner } from '../../../../src/domain/progression/carPaint.js'
import { projectShopStock, readShopStock } from '../../src/progression/shopStockReport.js'

const NOW = Date.parse('2026-12-18T12:00:00Z')

function account(gold: number, owned: boolean, coins?: number) {
  return { revision: 1, inventory: { ...createPaintInventory(), gold },
    garage: owned ? { [paintOwner('gold')]: { owned: ['gold'], equipped: 'gold' } } : {},
    hasWallet: coins !== undefined, coins }
}

interface Page {
  readonly resources: readonly unknown[]
  readonly continuationToken?: string
}

function source(...pages: Page[]) {
  const query = vi.fn(() => ({ fetchNext: async () => {
    const page = pages.shift()
    if (!page) throw new Error('Projection read beyond its page limit.')
    return page
  } }))
  return { players: { items: { query } } as unknown as Container, query }
}

function storeFixture() {
  let row: Record<string, unknown> | undefined
  let version = 0
  const persist = async (value: Record<string, unknown>) => {
    row = { ...structuredClone(value), _etag: String(++version) }
  }
  const create = vi.fn(async (value: Record<string, unknown>) => {
    if (row) throw { statusCode: 409 }
    await persist(value)
  })
  const replace = vi.fn(async (value: Record<string, unknown>, options: { accessCondition: { condition: string } }) => {
    if (options.accessCondition.condition !== row?._etag) throw { statusCode: 412 }
    await persist(value)
  })
  const read = vi.fn(async () => ({ resource: structuredClone(row) }))
  const store = { item: vi.fn(() => ({ read, replace })), items: { create } } as unknown as Container
  return { store, replace, read, create }
}

it('uses actual owned SR can eligibility, includes legacy empty wallets and reports capped ranks accurately', async () => {
  const { store } = storeFixture()
  const { players, query } = source({ resources: [
    account(500, false, 10), account(6, true), account(50, true, 30), account(1500, true, 2),
    { ...account(1, true), revision: 'bad' },
  ] })
  await projectShopStock(players, store, () => NOW)
  const report = await readShopStock(store)
  expect(report).toMatchObject({ coveredAccounts: 4, unreadableAccounts: 1, outstandingCoins: 42,
    startedAt: NOW, completedAt: NOW, medianEligibleCans: { cans: 28, atLeast: false },
    p90EligibleCans: { cans: 1025, atLeast: true } })
  expect(report?.distribution.filter(group => group.accounts > 0)).toEqual([
    { from: 0, through: 0, accounts: 1 }, { from: 1, through: 9, accounts: 1 },
    { from: 50, through: 99, accounts: 1 }, { from: 1025, through: null, accounts: 1 },
  ])
  expect(query).toHaveBeenCalledWith(expect.objectContaining({ query: expect.stringContaining('NOT IS_DEFINED(c.accountDeletionRequestedAt)') }),
    { maxItemCount: 128 })
  expect(query).toHaveBeenCalledWith(expect.objectContaining({ query: expect.stringContaining('NOT IS_DEFINED(c.testRunId)') }),
    { maxItemCount: 128 })
})

it('resumes bounded pages and publishes only completed sweeps', async () => {
  const { store } = storeFixture()
  const initial = source({ resources: [account(10, true, 99)] })
  await projectShopStock(initial.players, store, () => NOW)
  const beginning = source(...Array.from({ length: 5 }, (_, index) => ({
    resources: [account(1, true, 1)], continuationToken: `page-${index + 1}`,
  })))
  await projectShopStock(beginning.players, store, () => NOW + 1000)
  expect(beginning.query).toHaveBeenCalledTimes(5)
  expect(await readShopStock(store)).toMatchObject({ outstandingCoins: 99, completedAt: NOW })

  const ending = source({ resources: [account(7, true, 7)] })
  await projectShopStock(ending.players, store, () => NOW + 2000)
  expect(ending.query).toHaveBeenCalledWith(expect.anything(), { maxItemCount: 128, continuationToken: 'page-5' })
  expect(await readShopStock(store)).toMatchObject({
    coveredAccounts: 6, outstandingCoins: 12, startedAt: NOW + 1000, completedAt: NOW + 2000,
  })
})

it('replaces old revisions and removes hard-deleted owners on the next complete sweep', async () => {
  const { store } = storeFixture()
  const before = source({ resources: [account(18, true, 8), account(30, true, 44)] })
  await projectShopStock(before.players, store, () => NOW)
  const revised = source({ resources: [{ ...account(3, true, 10), revision: 2 }] })
  await projectShopStock(revised.players, store, () => NOW + 2000)
  expect(await readShopStock(store)).toMatchObject({ coveredAccounts: 1, outstandingCoins: 10,
    medianEligibleCans: { cans: 3, atLeast: false }, p90EligibleCans: { cans: 3, atLeast: false } })
  const deleted = source({ resources: [] })
  await projectShopStock(deleted.players, store, () => NOW + 3000)
  expect(await readShopStock(store)).toMatchObject({ coveredAccounts: 0, outstandingCoins: 0, medianEligibleCans: null })
})

it('does not publish a conflicting page or advance its continuation', async () => {
  const { store, replace } = storeFixture()
  await projectShopStock(source({ resources: [account(4, true, 11)] }).players, store, () => NOW)
  replace.mockRejectedValueOnce({ statusCode: 412 })
  await projectShopStock(source({ resources: [account(1, true, 1)], continuationToken: 'loser' }).players, store, () => NOW + 1000)
  expect(await readShopStock(store)).toMatchObject({ outstandingCoins: 11 })
  const next = source({ resources: [account(2, true, 2)] })
  await projectShopStock(next.players, store, () => NOW + 2000)
  expect(next.query).toHaveBeenCalledWith(expect.anything(), { maxItemCount: 128 })
  expect(await readShopStock(store)).toMatchObject({ outstandingCoins: 2 })
})

it('averages the tracked cohort, includes combined sales at zero and excludes gifts before the first sale', async () => {
  const { store } = storeFixture()
  const after = NOW + 6 * 3_600_000
  const { players } = source({
    resources: [
      { ...account(1, true, 10), shopTiming: { firstSrSaleAt: NOW, firstPurchaseAt: after } },
      { ...account(1, true, 5), shopTiming: { firstSrSaleAt: NOW, firstPurchaseAt: NOW } },
      { ...account(1, true, 8), shopTiming: { firstSrSaleAt: after, firstPurchaseAt: NOW } },
      { ...account(1, true, 2), shopTiming: { firstSrSaleAt: NOW } },
      account(1, true, 1),
    ],
  })
  await projectShopStock(players, store, () => after)
  expect(await readShopStock(store)).toMatchObject({ coveredAccounts: 5, purchaseTiming: { accounts: 2, meanHours: 3 } })
  await projectShopStock(source({ resources: [] }).players, store, () => after + 1)
  expect(await readShopStock(store)).toMatchObject({ purchaseTiming: { accounts: 0, meanHours: null } })
})
