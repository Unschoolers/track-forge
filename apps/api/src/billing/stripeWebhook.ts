import { createHmac, timingSafeEqual } from 'node:crypto'

const TIMESTAMP_PATTERN = /^\d+$/
const SIGNATURE_PATTERN = /^[0-9a-f]{64}$/i
const EVENT_ID_PATTERN = /^evt_[A-Za-z0-9_]+$/
const WEBHOOK_TOLERANCE_SECONDS = 300
const MILLISECONDS_PER_SECOND = 1000

export class InvalidStripeEvent extends Error {
  override readonly name = 'InvalidStripeEvent'
}

export interface StripeEvent {
  readonly id: string
  readonly type: string
  readonly livemode: unknown
  readonly occurredAt: number
  readonly object: Record<string, unknown>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function stripeRecord(value: unknown): Record<string, unknown> | undefined {
  return isRecord(value) ? value : undefined
}

function parseSignatureHeader(header: string): { timestamp: string; signatures: string[] } {
  let timestamp: string | undefined
  const signatures: string[] = []
  for (const part of header.split(',')) {
    const field = part.trim()
    if (field.startsWith('t=') && timestamp === undefined) timestamp = field.slice('t='.length)
    if (field.startsWith('v1=')) signatures.push(field.slice('v1='.length))
  }
  if (timestamp === undefined || !TIMESTAMP_PATTERN.test(timestamp) || signatures.length === 0) {
    throw new InvalidStripeEvent('Invalid Stripe signature header.')
  }
  return { timestamp, signatures }
}

function verifySignature(raw: string, header: string, secret: string): void {
  const { timestamp, signatures } = parseSignatureHeader(header)
  const nowSeconds = Math.floor(Date.now() / MILLISECONDS_PER_SECOND)
  if (Math.abs(nowSeconds - Number(timestamp)) > WEBHOOK_TOLERANCE_SECONDS) {
    throw new InvalidStripeEvent('Stripe webhook timestamp is outside the accepted tolerance.')
  }
  const expected = createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest()
  const valid = signatures.some(candidate => SIGNATURE_PATTERN.test(candidate)
    && timingSafeEqual(expected, Buffer.from(candidate, 'hex')))
  if (!valid) throw new InvalidStripeEvent('Invalid Stripe webhook signature.')
}

function decodeEvent(value: unknown): StripeEvent {
  const event = stripeRecord(value)
  const object = stripeRecord(stripeRecord(event?.data)?.object)
  if (typeof event?.id !== 'string' || !EVENT_ID_PATTERN.test(event.id)
      || typeof event.type !== 'string' || !event.type || !object) {
    throw new InvalidStripeEvent('Invalid Stripe webhook event.')
  }
  const occurredAt = typeof event.created === 'number' ? event.created * MILLISECONDS_PER_SECOND : NaN
  if (!Number.isSafeInteger(occurredAt) || occurredAt <= 0) {
    throw new InvalidStripeEvent('Invalid Stripe webhook creation time.')
  }
  return { id: event.id, type: event.type, livemode: event.livemode, occurredAt, object }
}

export function verifyStripeEvent(raw: string, signature: string, webhookSecret: string): StripeEvent {
  const secret = webhookSecret.trim()
  if (!secret) throw new Error('Missing Stripe webhook secret.')
  verifySignature(raw, signature, secret)
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    throw new InvalidStripeEvent('Invalid Stripe webhook JSON.')
  }
  return decodeEvent(value)
}
