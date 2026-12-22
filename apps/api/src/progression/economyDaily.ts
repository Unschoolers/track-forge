import { createPaintInventory, paintTotal, PAINT_IDS, type PaintColor } from '../../../../src/domain/progression/carPaint.js'
import type { PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { emptyShopEconomyDaily, type ShopEconomyDaily } from './shopEconomyDaily.js'

type PaintCounts = Record<PaintColor, number>
type RewardType = Exclude<PaintTransaction['type'], 'opening-balance' | 'paint-purchase' | 'paint-conversion' | 'shop-sale'>

function emptyCounts(): PaintCounts {
  return { ...createPaintInventory() }
}

export function emptyEconomyDaily() {
  return {
    granted: emptyCounts(),
    spent: emptyCounts(),
    grantedBySource: {
      'quest-reward': emptyCounts(),
      'inbox-gift': emptyCounts(),
      'driver-level-reward': emptyCounts(),
      'live-event-reward': emptyCounts(),
    } satisfies Record<RewardType, PaintCounts>,
    conversions: { granted: emptyCounts(), spent: emptyCounts() },
  }
}

// Previous projection rows have no Shop counters and remain readable.
export type EconomyDaily = ReturnType<typeof emptyEconomyDaily> & { shop?: ShopEconomyDaily }

export function shopEconomyTotals(day: EconomyDaily): ShopEconomyDaily {
  day.shop ??= emptyShopEconomyDaily()
  return day.shop
}

export function addEconomyTransaction(totals: EconomyDaily, tx: PaintTransaction): void {
  if (tx.type === 'opening-balance' || tx.type === 'shop-sale') return
  for (const color of PAINT_IDS) {
    const amount = tx.delta[color] ?? 0
    if (!amount) continue
    if (tx.type === 'paint-conversion') {
      if (amount > 0) totals.conversions.granted[color] += amount
      else totals.conversions.spent[color] -= amount
    } else if (tx.type === 'paint-purchase') {
      totals.spent[color] -= amount
    } else {
      totals.granted[color] += amount
      totals.grantedBySource[tx.type][color] += amount
    }
  }
}

export function grantDistribution(totals: EconomyDaily) {
  const totalGranted = paintTotal(totals.granted)
  const percentGranted = emptyCounts()
  if (totalGranted) {
    for (const color of PAINT_IDS) percentGranted[color] = totals.granted[color] * 100 / totalGranted
  }
  return { totalGranted, percentGranted }
}
