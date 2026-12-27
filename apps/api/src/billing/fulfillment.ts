import { createHash } from 'node:crypto'
import { emptyShopWallet } from '../../../../src/domain/progression/shopWallet.js'
import { seasonAt } from '../admin/seasons/registry.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { unlockPremium } from '../progression/progress.js'
import { commitBillingProgress, readProgress, type StoredProgress } from '../progression/repository.js'
import { requireRegisteredReward } from '../progression/rewardEligibility.js'
import type { Product } from './catalog.js'

interface Payment {
  readonly userId: string
  readonly provider: 'stripe' | 'play'
  readonly reference: string
  readonly purchasedAt: number
  readonly product: Product
  readonly finalized?: boolean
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
      throw new Error('Payment receipt conflict.')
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

async function grant(config: ApiConfig, current: StoredProgress, payment: Payment, grantedAt: number) {
  const { product, provider, userId, purchasedAt } = payment
  const receipt = { id: receiptKey(payment), userId, provider, productId: product.id,
    kind: 'billing-receipt', schemaVersion: 1, ttl: -1, grantedAt, purchasedAt }
  if (product.kind === 'coins') {
    const wallet = current.shop ?? emptyShopWallet()
    const coins = wallet.coins + product.coins
    if (!Number.isSafeInteger(coins)) throw new Error('Coin limit reached.')
    return commitBillingProgress(config, current, { ...current, shop: { ...wallet, coins } },
      { ...receipt, coins: product.coins, walletRevision: current.revision + 1 })
  }
  const season = await seasonAt(config, purchasedAt)
  if (!season?.advanced || season.id !== product.seasonId) throw new Error('Season purchase needs review.')
  const next = unlockPremium(current, season, grantedAt)
  return commitBillingProgress(config, current, next, { ...receipt, seasonId: season.id })
}

/** Receipt creation and the inventory replacement share one player-partition batch.
 * A lost response is safe to retry. Never recreate a deleted player's progress. */
export async function fulfill(config: ApiConfig, payment: Payment): Promise<void> {
  await requireRegisteredReward(config, payment.userId)
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    if (await delivered(config, payment)) return
    if (payment.finalized) throw new Error('Finalized purchase has no matching receipt.')
    const current = await billableProgress(config, payment.userId)
    if (current.firstSyncedAt && Math.floor(current.firstSyncedAt / MS_PER_SECOND) > Math.floor(payment.purchasedAt / MS_PER_SECOND))
      throw new Error('Purchase predates this player inventory.')
    if (await grant(config, current, payment, Date.now())) return
  }
  if (!await delivered(config, payment)) throw new Error('Payment delivery needs retry.')
}
