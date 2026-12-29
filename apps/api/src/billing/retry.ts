import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { deliverOrder } from './delivery.js'
import { billingActive, playSettings, stripeSettings } from './deliveryConfig.js'
import { type BillingProvider, dueOrders, isOrderReference, readOrder } from './orders.js'
import { orderMatchesMode } from './environment.js'

export async function retryOrder(config: ApiConfig, userId: string, reference: string, _actor: string) {
  if (!billingActive()) throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Purchases unavailable.')
  const order = isOrderReference(reference) ? await readOrder(config, userId, reference) : undefined
  if (!order || !orderMatchesMode(config, order.productId)) throw new HttpError(HTTP_STATUS.notFound, 'Payment order not found.')
  if (order.status === 'review')
    throw new HttpError(HTTP_STATUS.conflict, 'This payment requires manual review.')
  const result = await deliverOrder(config, order, { immediate: true })
  return { reference: result.reference, status: result.status, attempts: result.attempts,
    ...(result.failure ? { failure: result.failure } : {}) }
}

export async function retryDue(config: ApiConfig, now = Date.now()) {
  const summary = { processed: 0, failed: 0 }
  if (!billingActive()) return summary
  const providers: BillingProvider[] = []
  if (stripeSettings(config)) providers.push('stripe')
  if (playSettings(config)) providers.push('play')
  if (!providers.length) return summary
  const due = await dueOrders(config, now, providers)
  const processed = await Promise.allSettled(due.map(async pointer => {
    const order = await readOrder(config, pointer.userId, pointer.id)
    if (!order) return false
    await deliverOrder(config, order, { now })
    return true
  }))
  for (const result of processed) {
    if (result.status === 'rejected') summary.failed++
    else if (result.value) summary.processed++
  }
  return summary
}
