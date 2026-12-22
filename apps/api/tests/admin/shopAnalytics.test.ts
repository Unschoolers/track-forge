import { expect, it } from 'vitest'
import { addShopOperation, emptyShopEconomyDaily, mergeShopEconomyDaily, type ShopEconomyDaily } from '../../src/progression/shopEconomyDaily.js'
import { summarizeShopCampaigns } from '../../src/progression/shopCampaigns.js'
import type { ShopReceipt } from '../../../../src/domain/progression/shopCommand.js'

function purchase(revision: number, spent: number): ShopReceipt {
  const operationId = '00000000-0000-4000-8000-000000000000'
  return { operationId, timestamp: 0, credited: 0, spent, balance: 0,
    command: { operationId, kind: 'purchase', key: { car: 'red', item: 'chrome' }, lines: [],
      rate: 5, price: spent, expectedRevision: 1, offerRevision: revision } }
}

it('reports the actual prices paid under one campaign revision and preserves unclassified history', () => {
  const day: ShopEconomyDaily = emptyShopEconomyDaily()
  const old: ShopEconomyDaily = { ...emptyShopEconomyDaily(), purchaseCount: 2, coinsSpent: 230 }
  addShopOperation(day, purchase(4, 200))
  addShopOperation(day, purchase(4, 120))
  mergeShopEconomyDaily(day, old)
  expect(summarizeShopCampaigns(day.campaigns, day.purchaseCount, day.coinsSpent)).toEqual({
    revisions: [{ revision: 4, count: 2, coins: 320, minPrice: 120, maxPrice: 200 }], earlier: null,
    unclassified: { count: 2, coins: 230 },
  })
})

it('keeps a fixed set of most recent campaign revisions and preserves gross outside that set', () => {
  const left: ShopEconomyDaily = emptyShopEconomyDaily()
  const right: ShopEconomyDaily = emptyShopEconomyDaily()
  for (let revision = 1; revision <= 20; revision++) addShopOperation(left, purchase(revision, 100))
  addShopOperation(right, purchase(1, 150))
  addShopOperation(right, purchase(24, 200))
  mergeShopEconomyDaily(right, left)
  const result = summarizeShopCampaigns(right.campaigns, right.purchaseCount, right.coinsSpent)
  expect(result.revisions).toHaveLength(16)
  expect(result.revisions[0]?.revision).toBe(24)
  expect(result.revisions.at(-1)?.revision).toBe(6)
  expect(result.earlier).toEqual({ count: 6, coins: 650, minPrice: 100, maxPrice: 150 })
  expect(result.unclassified).toEqual({ count: 0, coins: 0 })
})
