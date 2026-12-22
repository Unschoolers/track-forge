import type { ShopReceipt } from '../../../../src/domain/progression/shopCommand.js'
import type { ShopWallet } from '../../../../src/domain/progression/shopWallet.js'

export interface ShopPurchaseTiming {
  readonly firstSrSaleAt?: number
  readonly firstPurchaseAt?: number
}

const HOUR_MS = 3_600_000

function previousShopActivity(wallet: ShopWallet | undefined): boolean {
  return Boolean(wallet && (wallet.coins > 0 || wallet.owned.length > 0))
}

/** Timing starts from a known clean history. Old funded wallets and old owners
 * may already have earlier receipts, so a later operation cannot start their sample. */
export function observeShopPurchaseTiming(
  timing: ShopPurchaseTiming | undefined, wallet: ShopWallet | undefined, receipt: ShopReceipt,
): ShopPurchaseTiming | undefined {
  if (receipt.command.kind === 'equip' || (!timing && previousShopActivity(wallet))) return timing
  const firstSrSaleAt = timing?.firstSrSaleAt ?? (receipt.credited > 0 ? receipt.timestamp : undefined)
  const firstPurchaseAt = timing?.firstPurchaseAt ?? (receipt.command.kind === 'purchase' ? receipt.timestamp : undefined)
  return {
    ...(firstSrSaleAt === undefined ? {} : { firstSrSaleAt }),
    ...(firstPurchaseAt === undefined ? {} : { firstPurchaseAt }),
  }
}

function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** Only a verified sale followed by the first purchase enters the cohort. */
export function hoursFromFirstSrSale(value: unknown): number | undefined {
  if (!value || typeof value !== 'object' || !('firstSrSaleAt' in value && 'firstPurchaseAt' in value)) return undefined
  const { firstSrSaleAt, firstPurchaseAt } = value
  if (!timestamp(firstSrSaleAt) || !timestamp(firstPurchaseAt) || firstPurchaseAt < firstSrSaleAt) return undefined
  return (firstPurchaseAt - firstSrSaleAt) / HOUR_MS
}
