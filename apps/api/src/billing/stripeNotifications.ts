import { findStripeCheckoutForPayment, requireStripeMode, type StripeConfig, stripePaymentIntentId } from './stripe.js'
import { verifyStripeEvent } from './stripeWebhook.js'

interface StripeReview {
  readonly provider: 'stripe'
  readonly reason: 'refunded' | 'disputed'
  readonly eventId: string
  readonly reference: string
  readonly userId: string
  readonly packId: string
  readonly paymentIntentId: string
  readonly occurredAt: number
}

const STRIPE_REVIEW_EVENTS: ReadonlyMap<string, StripeReview['reason']> = new Map([
  ['charge.refunded', 'refunded'],
  ['charge.dispute.created', 'disputed'],
])

export async function verifyStripeReview(config: StripeConfig, raw: string, signature: string): Promise<StripeReview | null> {
  const event = verifyStripeEvent(raw, signature, config.webhookSecret)
  const reason = STRIPE_REVIEW_EVENTS.get(event.type)
  if (!reason) return null
  requireStripeMode(config, event.livemode)
  requireStripeMode(config, event.object.livemode)
  const paymentIntentId = stripePaymentIntentId(event.object.payment_intent)
  if (!paymentIntentId) return null
  const checkout = await findStripeCheckoutForPayment(config, paymentIntentId)
  if (!checkout) return null
  return {
    provider: 'stripe',
    reason,
    eventId: event.id,
    reference: checkout.sessionId,
    userId: checkout.userId,
    packId: checkout.packId,
    paymentIntentId,
    occurredAt: event.occurredAt,
  }
}
