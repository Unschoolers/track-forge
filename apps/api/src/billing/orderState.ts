import { randomUUID } from 'node:crypto'
import type { ApiConfig } from '../infrastructure/config.js'
import { type BillingOrder, type OrderFailure, readOrder, replaceOrder } from './orders.js'

const LEASE_MS = 180_000
const FIRST_RETRY_MS = 60_000
const BACKOFF_MULTIPLIER = 2
const MAX_RETRY_MS = 7_200_000
const MAX_FAILURES = 12
const STALE_AFTER_MS = 604_800_000
const MAX_WRITES = 4

export async function claimOrder(config: ApiConfig, order: BillingOrder, now: number, immediate: boolean): Promise<BillingOrder | undefined> {
  const current = await readOrder(config, order.userId, order.id)
  if (!current || current.lease && current.lease.until > now) return
  if (!eligible(current, now, immediate)) return
  const lease = { id: randomUUID(), until: now + LEASE_MS }
  if (!await replaceOrder(config, { ...current, lease })) return
  const claimed = await readOrder(config, current.userId, current.id)
  if (claimed?.lease?.id === lease.id) return claimed
}

function eligible(order: BillingOrder, now: number, immediate: boolean): boolean {
  if (order.status === 'delivered' || order.status === 'cancelled' || order.status === 'review') return false
  return immediate || order.nextAttemptAt !== undefined && order.nextAttemptAt <= now
}

export async function latestClaim(config: ApiConfig, owned: BillingOrder) {
  const current = await readOrder(config, owned.userId, owned.id)
  return current?.lease?.id === owned.lease?.id ? current : undefined
}

export async function updateClaim(config: ApiConfig, order: BillingOrder, next: (current: BillingOrder) => BillingOrder): Promise<BillingOrder> {
  for (let attempt = 0; attempt < MAX_WRITES; attempt++) {
    const current = await readOrder(config, order.userId, order.id)
    if (!current || current.lease?.id !== order.lease?.id) return current ?? order
    const document = next(current)
    if (await replaceOrder(config, document)) return document
  }
  throw new Error('Payment order changed during processing.')
}

export function reviewState(order: BillingOrder, failure: OrderFailure, now: number): BillingOrder {
  const { lease: _lease, nextAttemptAt: _due, ...rest } = order
  return { ...rest, failure, status: 'review', updatedAt: now }
}

export function finishState(order: BillingOrder, status: 'delivered' | 'cancelled', now: number): BillingOrder {
  const { lease: _lease, nextAttemptAt: _due, failure: _failure, sealedToken: _token, stripeNotice: _notice, ...rest } = order
  return { ...rest, status, updatedAt: now }
}

export function waitState(order: BillingOrder, now: number): BillingOrder {
  const { lease: _lease, failure: _failure, ...rest } = order
  if (order.creditedAt !== undefined) return retryState(order, 'finalization-unavailable', now)
  if (now - order.createdAt > STALE_AFTER_MS) return reviewState(order, 'retry-limit', now)
  return { ...rest, status: 'pending', attempts: 0, nextAttemptAt: now + FIRST_RETRY_MS, updatedAt: now }
}

export function retryState(order: BillingOrder, reason: OrderFailure, now: number): BillingOrder {
  const { lease: _lease, ...rest } = order
  const attempts = order.attempts + 1
  if (attempts >= MAX_FAILURES) return reviewState({ ...rest, attempts }, 'retry-limit', now)
  const delay = Math.min(MAX_RETRY_MS, FIRST_RETRY_MS * BACKOFF_MULTIPLIER ** (attempts - 1))
  return { ...rest, attempts, status: order.creditedAt === undefined ? 'retryable' : 'credited-unfinalized',
    failure: reason, updatedAt: now, nextAttemptAt: now + delay }
}

export async function flagOrder(config: ApiConfig, order: BillingOrder, reason: 'refunded' | 'disputed', now: number): Promise<void> {
  for (let attempt = 0; attempt < MAX_WRITES; attempt++) {
    const current = await readOrder(config, order.userId, order.id)
    if (!current) return
    if (current.failure === reason) return
    const { sealedToken: _token, stripeNotice: _notice, ...review } = reviewState(current, reason, now)
    if (await replaceOrder(config, review)) return
  }
  throw new Error('Payment reversal could not be saved.')
}

/** A cancellation arriving during fulfillment invalidates its credit operation's ETag. */
export async function cancelUnpaidOrder(config: ApiConfig, order: BillingOrder, now: number): Promise<BillingOrder> {
  for (let attempt = 0; attempt < MAX_WRITES; attempt++) {
    const current = await readOrder(config, order.userId, order.id)
    if (!current || current.status === 'cancelled' || current.status === 'review') return current ?? order
    const next = current.creditedAt === undefined ? finishState(current, 'cancelled', now) : reviewState(current, 'refunded', now)
    if (await replaceOrder(config, next)) return next
  }
  throw new Error('Payment cancellation could not be saved.')
}
