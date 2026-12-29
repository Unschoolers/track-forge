import { createHash } from 'node:crypto'
import type { OperationInput } from '@azure/cosmos'
import { emptyShopWallet } from '../../../../src/domain/progression/shopWallet.js'
import { seasonAt } from '../admin/seasons/registry.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { playerSeasonPass, unlockPremium } from '../progression/progress.js'
import { commitBillingProgress, readProgress, type StoredProgress } from '../progression/repository.js'
import { requireRegisteredReward } from '../progression/rewardEligibility.js'
import type { Product } from './catalog.js'
import type { OrderFailure } from './orders.js'
import { billingPlayerAllowed } from './access.js'
import { billingMode, orderMatchesMode } from './environment.js'

export interface Payment {
  readonly userId: string
  readonly provider: 'stripe' | 'play'
  readonly reference: string
  readonly purchasedAt: number
  readonly product: Product
  readonly finalized?: boolean
  readonly amount?: { readonly currency: string; readonly amountMinor: number }
}

interface DeliveryGuard {
  beforeCredit(): Promise<void>
  operation(grantedAt: number): OperationInput
}

export class BillingReview extends Error {
  constructor(readonly reason: OrderFailure, message: string) {
    super(message)
  }
}

const MS_PER_SECOND = 1000
const MAX_ATTEMPTS = 4

function receiptKey(payment: Payment) {
  return `billing:${payment.provider}:${createHash('sha256').update(payment.reference).digest('hex')}`
}

async function delivered(config: ApiConfig, payment: Payment): Promise<boolean> {
  const id = receiptKey(payment)
  const { userId, product, provider } = payment
  try {
    const item = cosmosContainer(config, 'players').item(id, userId)
    const { resource } = await withCosmosRetry(() => item.read<Record<string, unknown>>())
    if (!resource) return false
    if (resource.kind !== 'billing-receipt' || resource.schemaVersion !== 1 || resource.userId !== userId ||
      resource.provider !== provider || resource.productId !== product.id || resource.id !== id)
      throw new BillingReview('receipt-conflict', 'Payment receipt conflict.')
    return true
  } catch (error) {
    if (isNotFoundError(error)) return false
    throw error
  }
}

export async function billableProgress(config: ApiConfig, userId: string) {
  const current = await readProgress(config, userId)
  if (!current || current.accountDeletionRequestedAt !== undefined)
    throw new HttpError(HTTP_STATUS.conflict, 'Account unavailable for purchases.')
  return current
}

function premiumUpgrade(current: StoredProgress, season: Awaited<ReturnType<typeof seasonAt>>, product: Extract<Product, { kind: 'premium' }>,
  grantedAt: number): StoredProgress | ReturnType<typeof unlockPremium> {
  if (!season?.advanced || season.id !== product.seasonId) throw new BillingReview('season-mismatch', 'Season purchase needs review.')
  const previous = playerSeasonPass(current, season.id)
  if (previous?.season.advanced) throw new BillingReview('premium-duplicate', 'Premium is already owned for this season.')
  if (previous && previous.season.revision !== season.revision)
    throw new BillingReview('season-mismatch', 'Season purchase needs review.')
  return unlockPremium(current, season, grantedAt)
}

async function grant(config: ApiConfig, current: StoredProgress, payment: Payment, grantedAt: number, guard?: OperationInput) {
  const { product, provider, userId, purchasedAt, amount } = payment
  const receipt = { id: receiptKey(payment), userId, provider, productId: product.id,
    kind: 'billing-receipt', schemaVersion: 1, ttl: -1, grantedAt, purchasedAt, ...amount }
  if (product.kind === 'coins') {
    const wallet = current.shop ?? emptyShopWallet()
    const coins = wallet.coins + product.coins
    if (!Number.isSafeInteger(coins)) throw new BillingReview('wallet-limit', 'Coin limit reached.')
    return commitBillingProgress(config, current, { ...current, shop: { ...wallet, coins } },
      { ...receipt, coins: product.coins, walletRevision: current.revision + 1 }, guard)
  }
  const season = await seasonAt(config, purchasedAt)
  const next = premiumUpgrade(current, season, product, grantedAt)
  return commitBillingProgress(config, current, next, { ...receipt, seasonId: product.seasonId }, guard)
}

/** Receipt creation and the inventory replacement share one player-partition batch.
 * A lost response is safe to retry. Never recreate a deleted player's progress. */
export async function fulfill(config: ApiConfig, payment: Payment, guard?: DeliveryGuard): Promise<void> {
  await requireRegisteredReward(config, payment.userId)
  await requireDeliveryAccess(config, payment)
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (await delivered(config, payment)) return
    if (payment.finalized) throw new BillingReview('finalized-without-receipt', 'Finalized purchase has no matching receipt.')
    const current = await billableProgress(config, payment.userId)
    if (current.firstSyncedAt && Math.floor(current.firstSyncedAt / MS_PER_SECOND) > Math.floor(payment.purchasedAt / MS_PER_SECOND))
      throw new BillingReview('stale-inventory', 'Purchase predates this player inventory.')
    await guard?.beforeCredit()
    const grantedAt = Date.now()
    if (await grant(config, current, payment, grantedAt, guard?.operation(grantedAt))) return
  }
  if (!await delivered(config, payment)) throw new Error('Payment delivery needs retry.')
}

async function requireDeliveryAccess(config: ApiConfig, payment: Payment): Promise<void> {
  if (!orderMatchesMode(config, payment.product.id))
    throw new BillingReview('invalid-payment', 'Payment is outside the configured mode.')
  if (billingMode(config) !== 'owner-test') return
  if (payment.provider !== 'stripe' || !await billingPlayerAllowed(config, payment.userId))
    throw new BillingReview('invalid-payment', 'Owner sandbox access required.')
}
