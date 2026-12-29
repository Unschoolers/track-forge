import { createHash } from 'node:crypto'
import type { OperationInput } from '@azure/cosmos'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import type { StoredProgress } from '../progression/repository.js'
import type { StripeCheckoutNotice } from './stripe.js'
import { orderModeFilter } from './environment.js'

export type BillingProvider = 'stripe' | 'play'
export type OrderStatus = 'pending' | 'retryable' | 'credited-unfinalized' | 'review' | 'delivered' | 'cancelled'
export type OrderFailure = 'provider-unavailable' | 'delivery-unavailable' | 'finalization-unavailable' |
  'invalid-payment' | 'unknown-product' | 'receipt-conflict' | 'finalized-without-receipt' | 'premium-duplicate' |
  'premium-reservation-conflict' | 'inventory-unavailable' | 'stale-inventory' | 'season-mismatch' |
  'refunded' | 'disputed' | 'retry-limit' | 'token-unavailable' | 'wallet-limit'

export interface BillingOrder {
  readonly kind: 'billing-order'
  readonly schemaVersion: 1
  readonly ttl: -1
  readonly id: string
  readonly reference: string
  readonly userId: string
  readonly provider: BillingProvider
  readonly status: OrderStatus
  readonly createdAt: number
  readonly updatedAt: number
  readonly attempts: number
  readonly nextAttemptAt?: number
  readonly failure?: OrderFailure
  readonly purchasedAt?: number
  readonly creditedAt?: number
  readonly productId?: string
  readonly offerHint?: string
  readonly seasonId?: string
  readonly coins?: number
  readonly currency?: string
  readonly amountMinor?: number
  readonly providerOrderId?: string
  readonly requestId?: string
  readonly sealedToken?: string
  readonly stripeNotice?: StripeCheckoutNotice
  readonly lease?: { readonly id: string; readonly until: number }
  readonly _etag?: string
}

const OUTSTANDING_LIMIT = 24
const RETRY_LIMIT = 8
const ORDER_KEY = /^order:(stripe|play):[0-9a-f]{64}$/

export function orderKey(provider: BillingProvider, reference: string): string {
  return `order:${provider}:${createHash('sha256').update(reference).digest('hex')}`
}

export function isOrderReference(value: string): boolean {
  return ORDER_KEY.test(value)
}

export async function readBillingDocument<T extends { id: string; userId: string }>(
  config: ApiConfig, userId: string, id: string
): Promise<T | undefined> {
  const item = cosmosContainer(config, 'players').item(id, userId)
  try {
    const { resource } = await withCosmosRetry(() => item.read<T>())
    if (resource && (resource.id !== id || resource.userId !== userId)) throw new Error('Billing document identity mismatch.')
    return resource
  } catch (error) {
    if (isNotFoundError(error)) return
    throw error
  }
}

export async function readOrder(config: ApiConfig, userId: string, reference: string): Promise<BillingOrder | undefined> {
  const order = await readBillingDocument<BillingOrder>(config, userId, reference)
  if (!order) return
  if (order.kind !== 'billing-order' || order.schemaVersion !== 1 || order.reference !== reference ||
    !isOrderReference(reference) || !reference.startsWith(`order:${order.provider}:`) || !order._etag)
    throw new Error('Invalid stored payment order.')
  return order
}

/** The create runs with the same inventory ETag changed by deletion admission. */
export function billingInventoryGuard(progress: StoredProgress): OperationInput {
  if (!progress._etag || progress.accountDeletionRequestedAt !== undefined) throw new Error('Invalid payment inventory fence.')
  return {
    operationType: 'Patch', id: progress.id, ifMatch: progress._etag,
    resourceBody: {
      condition: `FROM c WHERE c._etag = ${JSON.stringify(progress._etag)} AND NOT IS_DEFINED(c.accountDeletionRequestedAt)`,
      operations: [{ op: 'set', path: '/revision', value: progress.revision }],
    },
  }
}

export async function createOrder(config: ApiConfig, order: BillingOrder, progress: StoredProgress): Promise<BillingOrder> {
  if (progress.userId !== order.userId) throw new Error('Invalid payment owner.')
  await writePlayerOwnerBatch(config, order.userId, [
    { operationType: 'Create', resourceBody: { ...order } },
    billingInventoryGuard(progress),
  ])
  const stored = await readOrder(config, order.userId, order.id)
  if (!stored || stored.provider !== order.provider || stored.kind !== 'billing-order') throw new Error('Payment order unavailable.')
  return stored
}

export function replaceOrder(config: ApiConfig, order: BillingOrder): Promise<boolean> {
  const { _etag, ...document } = order
  if (!_etag) throw new Error('Missing payment order version.')
  return writePlayerOwnerBatch(config, order.userId, [{
    operationType: 'Replace', id: order.id, ifMatch: _etag, resourceBody: document,
  }])
}

export function newOrder(userId: string, provider: BillingProvider, reference: string, now: number): BillingOrder {
  const id = orderKey(provider, reference)
  return { id, reference: id, userId, provider, status: 'pending', kind: 'billing-order', schemaVersion: 1, ttl: -1,
    attempts: 0, createdAt: now, updatedAt: now, nextAttemptAt: now }
}

interface OrderPointer { readonly id: string; readonly userId: string }

export async function dueOrders(config: ApiConfig, now: number, providers: readonly BillingProvider[]): Promise<readonly OrderPointer[]> {
  const result = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<OrderPointer>({
    query: `SELECT TOP ${RETRY_LIMIT} c.id,c.userId FROM c WHERE c.kind = "billing-order" AND ARRAY_CONTAINS(@providers, c.provider)
      AND ${orderModeFilter(config)}
      AND c.nextAttemptAt <= @now AND (NOT IS_DEFINED(c.lease) OR c.lease.until <= @now)
      AND c.status IN ("pending","retryable","credited-unfinalized") ORDER BY c.nextAttemptAt ASC`,
    parameters: [{ name: '@now', value: now }, { name: '@providers', value: providers }],
  }, { maxItemCount: RETRY_LIMIT }).fetchAll())
  return result.resources
}

export async function playerOrders(config: ApiConfig, userId: string, provider: BillingProvider) {
  const result = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<BillingOrder>({
    query: `SELECT TOP ${OUTSTANDING_LIMIT} c.id,c.reference,c.status,c.productId,c.offerHint,c.provider,c.creditedAt FROM c
      WHERE c.kind = "billing-order" AND c.provider = @provider AND ${orderModeFilter(config)}
      AND c.status IN ("pending","retryable","credited-unfinalized","review") ORDER BY c.updatedAt DESC`,
    parameters: [{ name: '@provider', value: provider }],
  }, { partitionKey: userId, maxItemCount: OUTSTANDING_LIMIT }).fetchAll())
  return result.resources
}

export async function findPlayOrder(config: ApiConfig, token: string): Promise<OrderPointer | undefined> {
  const result = await withCosmosRetry(() => cosmosContainer(config, 'players').items.query<OrderPointer>({
    query: 'SELECT TOP 2 c.id,c.userId FROM c WHERE c.kind = "billing-order" AND c.id = @id',
    parameters: [{ name: '@id', value: orderKey('play', token) }],
  }, { maxItemCount: 2 }).fetchAll())
  return singleOwner(result.resources)
}

export function singleOwner<T>(matches: readonly T[]): T | undefined {
  if (matches.length > 1) throw new Error('Billing owner identity conflict.')
  return matches[0]
}
