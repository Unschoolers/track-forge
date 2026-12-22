import { CAR_IDS, type CarId } from '../../../../src/domain/carId.js'
import { createPaintInventory, PAINT_IDS, type PaintColor } from '../../../../src/domain/progression/carPaint.js'
import type { PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { SHOP_PREVIEW_ITEMS, type ShopItemId } from '../../../../src/domain/progression/shopCatalog.js'
import type { ShopReceipt } from '../../../../src/domain/progression/shopCommand.js'
import { emptyShopCampaignTotals, mergeShopCampaignTotals, recordCampaignPurchase, type ShopCampaignTotals } from './shopCampaigns.js'

type Purchases = Record<CarId, Record<ShopItemId, number>>

const SCALARS = ['coinsEarned', 'coinsSpent', 'sales', 'fundedPurchases', 'purchaseCount', 'debitReceipts'] as const

export function emptyShopEconomyDaily() {
  const purchases = Object.fromEntries(CAR_IDS.map(car => [
    car, Object.fromEntries(SHOP_PREVIEW_ITEMS.map(item => [item, 0])),
  ])) as Purchases
  return {
    coinsEarned: 0, coinsGifted: 0, coinsSpent: 0, sales: 0, fundedPurchases: 0, purchaseCount: 0, debitReceipts: 0,
    receiptCans: { ...createPaintInventory() }, debitedCans: { ...createPaintInventory() }, purchases,
  }
}

export type ShopEconomyDaily = ReturnType<typeof emptyShopEconomyDaily> & { campaigns?: ShopCampaignTotals }

function sum(previous: number, delta: number): number {
  const total = previous + delta
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('Invalid Shop economy total.')
  return total
}

export function addClaimedShopCoins(totals: ShopEconomyDaily, quantity: number): void {
  totals.coinsGifted = sum(totals.coinsGifted ?? 0, quantity)
}

export function addShopOperation(totals: ShopEconomyDaily, receipt: ShopReceipt): void {
  const { command, credited, spent } = receipt
  if (command.kind === 'equip') return
  totals.coinsEarned = sum(totals.coinsEarned, credited)
  totals.coinsSpent = sum(totals.coinsSpent, spent)
  for (const { color, count } of command.lines) totals.receiptCans[color] = sum(totals.receiptCans[color], count)
  if (command.kind === 'sale') {
    totals.sales = sum(totals.sales, 1)
    return
  }
  totals.campaigns ??= emptyShopCampaignTotals()
  recordCampaignPurchase(totals.campaigns, command.offerRevision, spent)
  const { car, item } = command.key
  totals.purchaseCount = sum(totals.purchaseCount, 1)
  if (credited) totals.fundedPurchases = sum(totals.fundedPurchases, 1)
  totals.purchases[car][item] = sum(totals.purchases[car][item] ?? 0, 1)
}

export function addShopPaintDebit(totals: ShopEconomyDaily, debit: PaintTransaction): void {
  if (debit.type !== 'shop-sale') throw new Error('Expected a Shop paint debit.')
  totals.debitReceipts = sum(totals.debitReceipts, 1)
  for (const color of PAINT_IDS) totals.debitedCans[color] = sum(totals.debitedCans[color], -(debit.delta[color] ?? 0))
}

function mergeCans(target: Record<PaintColor, number>, source: Readonly<Record<PaintColor, number>>): void {
  for (const color of PAINT_IDS) target[color] = sum(target[color], source[color])
}

export function mergeShopEconomyDaily(target: ShopEconomyDaily, source: ShopEconomyDaily): void {
  for (const key of SCALARS) target[key] = sum(target[key], source[key])
  addClaimedShopCoins(target, source.coinsGifted ?? 0)
  if (source.campaigns) {
    target.campaigns ??= emptyShopCampaignTotals()
    mergeShopCampaignTotals(target.campaigns, source.campaigns)
  }
  mergeCans(target.receiptCans, source.receiptCans)
  mergeCans(target.debitedCans, source.debitedCans)
  for (const car of CAR_IDS) {
    for (const item of SHOP_PREVIEW_ITEMS) target.purchases[car][item] = sum(target.purchases[car][item] ?? 0, source.purchases[car][item] ?? 0)
  }
}
