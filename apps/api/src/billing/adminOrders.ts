import { createHash, randomUUID } from 'node:crypto'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { isOrderReference, readOrder, type BillingOrder } from './orders.js'
import { retryOrder } from './retry.js'
import { orderMatchesMode, orderModeFilter } from './environment.js'

const LIMIT = 50
const ALERT_AGE_MS = 900_000 // 15 minutes
const LOOKUP_FIELDS = 2
const RETRY_FIELDS = 3
const orderFields = 'c.id,c.userId,c.productId,c.provider,c.status,c.updatedAt,c.purchasedAt,c.creditedAt,c.attempts,c.failure'
const attention = 'c.status IN ("pending","retryable","credited-unfinalized","review")'

export function adminOrder(row: BillingOrder, now: number) {
  const { id, userId, productId, provider, status, updatedAt, purchasedAt, creditedAt, attempts, failure } = row
  if (!isOrderReference(id) || !isPlayerId(userId)) throw new Error('Invalid order identity.')
  const overdue = purchasedAt !== undefined && creditedAt === undefined && now - purchasedAt >= ALERT_AGE_MS
  const retryable = status === 'retryable' || status === 'credited-unfinalized'
  return { reference: id, userId, productId, provider, status, updatedAt, attempts, failure, retryable, overdue,
    credited: creditedAt !== undefined }
}

export async function recentOrders(config: ApiConfig, userId?: string, suffix?: string) {
  const players = cosmosContainer(config, 'players')
  const where = suffix ? ' AND ENDSWITH(c.id, @suffix)' : userId ? '' : ` AND ${attention}`
  const query = `SELECT TOP ${LIMIT + 1} ${orderFields} FROM c WHERE c.kind = "billing-order" AND ${orderModeFilter(config)}${where} ORDER BY c.updatedAt DESC`
  const options = userId ? { partitionKey: userId } : {}
  const spec = suffix ? { query, parameters: [{ name: '@suffix', value: suffix }] } : query
  const { resources } = await withCosmosRetry(() => players.items.query<BillingOrder>(spec, options).fetchAll())
  const now = Date.now()
  return { more: resources.length > LIMIT, orders: resources.slice(0, LIMIT).map(row => adminOrder(row, now)) }
}

export async function overdueCount(config: ApiConfig, now: number) {
  const players = cosmosContainer(config, 'players')
  const { resources } = await withCosmosRetry(() => players.items.query<number>({
    query: 'SELECT VALUE COUNT(1) FROM c WHERE c.kind = "billing-order" AND c.purchasedAt <= @cutoff ' +
      'AND NOT IS_DEFINED(c.creditedAt) AND ' + orderModeFilter(config) + ' AND ' + attention,
    parameters: [{ name: '@cutoff', value: now - ALERT_AGE_MS }],
  }).fetchAll())
  return resources[0] ?? 0
}

export function readAdminAction(body: Record<string, unknown>) {
  const { action, userId, reference } = body
  if (action === 'lookup' && typeof reference === 'string' && /^[a-fA-F0-9]{12}$/.test(reference) &&
      Object.keys(body).length === LOOKUP_FIELDS) return { action, suffix: reference.toLowerCase() } as const
  if (isPlayerId(userId)) {
    if (action === 'history' && Object.keys(body).length === LOOKUP_FIELDS) return { action, userId } as const
    if (action === 'retry' && Object.keys(body).length === RETRY_FIELDS && typeof reference === 'string' && isOrderReference(reference))
      return { action, userId, reference } as const
  }
  throw new HttpError(HTTP_STATUS.badRequest, 'Provide a valid player and order.')
}

/** A manual attempt requires a committed audit record before it can touch delivery. */
export async function retryForOwner(config: ApiConfig, userId: string, reference: string, actor: string) {
  const order = await readOrder(config, userId, reference)
  if (order?.kind !== 'billing-order' || !orderMatchesMode(config, order.productId) || !adminOrder(order, Date.now()).retryable || !order._etag)
    throw new HttpError(HTTP_STATUS.conflict, 'Order changed. Refresh the payment list.')
  const id = `billing-audit:${randomUUID()}`
  const audit = { id, userId, kind: 'billing-audit', reference, action: 'retry', at: Date.now(), ttl: -1,
    actor: createHash('sha256').update(actor).digest('hex'), previous: order.status }
  const accepted = await writePlayerOwnerBatch(config, userId, [
    { operationType: 'Create', resourceBody: audit },
    { operationType: 'Patch', id: order.id, ifMatch: order._etag, resourceBody: {
      operations: [{ op: 'set', path: '/lastAdminAttempt', value: id }],
    } },
  ])
  if (!accepted) throw new HttpError(HTTP_STATUS.conflict, 'Order changed. Refresh the payment list.')
  let outcome = 'unconfirmed'
  try {
    const result = await retryOrder(config, userId, reference, audit.actor)
    outcome = result.status
  } finally {
    await auditResult(config, userId, id, outcome)
  }
  const after = await readOrder(config, userId, reference)
  if (!after) throw new Error('Payment retry unavailable.')
  return adminOrder(after, Date.now())
}

async function auditResult(config: ApiConfig, userId: string, id: string, outcome: string) {
  const saved = await writePlayerOwnerBatch(config, userId, [{ operationType: 'Patch', id, resourceBody: {
    operations: [{ op: 'set', path: '/result', value: outcome }, { op: 'set', path: '/completedAt', value: Date.now() }],
  } }])
  if (!saved) throw new Error('Payment retry audit unavailable.')
}
