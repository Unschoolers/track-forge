import { createHash } from 'node:crypto'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { playerSeasonPass } from '../progression/progress.js'
import type { Product } from './catalog.js'
import { billableProgress } from './fulfillment.js'
import { billingInventoryGuard, type BillingOrder, type BillingProvider, readBillingDocument } from './orders.js'

const MAX_ATTEMPTS = 4
// Stripe requires an expiry of at least 30 minutes. Keep a minute for the API round trip.
const STRIPE_SESSION_MS = 1_860_000
const STRIPE_RESERVATION_MS = 2_100_000
const PLAY_RESERVATION_MS = 1_800_000
const MAX_PENDING_MS = 604_800_000
const MS_PER_SECOND = 1000

type PremiumProduct = Extract<Product, { kind: 'premium' }>

interface Reservation {
  readonly id: string
  readonly reference: string
  readonly userId: string
  readonly kind: 'billing-premium-reservation'
  readonly provider: BillingProvider
  readonly requestId: string
  readonly productId: string
  readonly startedAt: number
  readonly expiresAt: number
  readonly providerOrder?: string
  readonly _etag?: string
  readonly ttl: -1
}

function reservationId(seasonId: string): string {
  return `billing-premium:${seasonId}`
}

function createReservation(userId: string, product: PremiumProduct, provider: BillingProvider, requestId: string, now: number): Reservation {
  const reference = `reservation:${createHash('sha256').update(JSON.stringify([userId, provider, requestId])).digest('hex')}`
  return { id: reservationId(product.seasonId), reference, userId, kind: 'billing-premium-reservation', provider,
    requestId, productId: product.id, startedAt: now, expiresAt: now + (provider === 'stripe' ? STRIPE_RESERVATION_MS : PLAY_RESERVATION_MS), ttl: -1 }
}

export function readReservation(config: ApiConfig, userId: string, seasonId: string): Promise<Reservation | undefined> {
  return readBillingDocument<Reservation>(config, userId, reservationId(seasonId))
}

async function storeReservation(config: ApiConfig, reservation: Reservation, previous?: Reservation, acquiringSeasonId?: string): Promise<boolean> {
  const progress = await billableProgress(config, reservation.userId)
  if (acquiringSeasonId && playerSeasonPass(progress, acquiringSeasonId)?.season.advanced)
    throw new HttpError(HTTP_STATUS.conflict, 'Offer unavailable.')
  const { _etag, ...document } = reservation
  return writePlayerOwnerBatch(config, reservation.userId, [
    previous?._etag
      ? { operationType: 'Replace', id: reservation.id, ifMatch: previous._etag, resourceBody: document }
      : { operationType: 'Create', resourceBody: document },
    billingInventoryGuard(progress),
  ])
}

async function reservePremium(config: ApiConfig, reservation: Reservation, seasonId: string): Promise<Reservation> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const active = await readReservation(config, reservation.userId, seasonId)
    if (active && active.expiresAt > reservation.startedAt) {
      if (active.provider === reservation.provider && active.requestId === reservation.requestId) return active
      throw new HttpError(HTTP_STATUS.conflict, 'A Premium checkout is already in progress.')
    }
    if (active?.requestId === reservation.requestId) throw new HttpError(HTTP_STATUS.conflict, 'Checkout expired. Start a new purchase.')
    if (await storeReservation(config, reservation, active, seasonId)) return reservation
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Checkout changed. Retry the purchase.')
}

export function reserveForProduct(
  config: ApiConfig, product: PremiumProduct, userId: string, purchase: { provider: BillingProvider; requestId: string; now: number }
): Promise<Reservation> {
  const reservation = createReservation(userId, product, purchase.provider, purchase.requestId, purchase.now)
  return reservePremium(config, reservation, product.seasonId)
}

export function stripeSessionExpiry(startedAt: number): number {
  return Math.ceil((startedAt + STRIPE_SESSION_MS) / MS_PER_SECOND)
}

function matchesOrder(reservation: Reservation, order: BillingOrder): boolean {
  if (reservation.provider !== order.provider) return false
  if (reservation.providerOrder) return reservation.providerOrder === order.id
  if (order.requestId) return reservation.requestId === order.requestId
  return order.provider === 'play' && (order.purchasedAt ?? order.createdAt) >= reservation.startedAt
}

export async function requireMatchingReservation(config: ApiConfig, order: BillingOrder, now: number): Promise<boolean> {
  if (!order.seasonId) return true
  const reservation = await readReservation(config, order.userId, order.seasonId)
  return !reservation || reservation.expiresAt <= now || matchesOrder(reservation, order)
}

export async function canResumeOrder(config: ApiConfig, order: BillingOrder, now: number): Promise<boolean> {
  if (!order.seasonId) return true
  const reservation = await readReservation(config, order.userId, order.seasonId)
  return !!reservation && reservation.expiresAt > now && matchesOrder(reservation, order)
}

export async function holdPendingReservation(config: ApiConfig, order: BillingOrder): Promise<void> {
  if (!order.seasonId) return
  const reservation = await readReservation(config, order.userId, order.seasonId)
  if (!reservation || !order.requestId || !matchesOrder(reservation, order) || reservation.providerOrder) return
  await storeReservation(config, { ...reservation, providerOrder: order.id, expiresAt: reservation.startedAt + MAX_PENDING_MS }, reservation)
}

export async function releaseReservation(config: ApiConfig, order: BillingOrder): Promise<void> {
  if (!order.seasonId) return
  const reservation = await readReservation(config, order.userId, order.seasonId)
  if (!reservation?.expiresAt || !(order.requestId || reservation.providerOrder) || !matchesOrder(reservation, order)) return
  await storeReservation(config, { ...reservation, expiresAt: 0 }, reservation)
}

export async function releaseUnlaunchedPlay(config: ApiConfig, userId: string, product: PremiumProduct, requestId: string): Promise<void> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const current = await readReservation(config, userId, product.seasonId)
    if (current?.provider !== 'play' || current.requestId !== requestId || current.providerOrder || !current.expiresAt) return
    if (await storeReservation(config, { ...current, expiresAt: 0 }, current)) return
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Checkout changed. Retry cancellation.')
}
