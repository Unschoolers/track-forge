import { isGiftKey, MAX_GIFT_MESSAGE_LENGTH } from '../../../../src/domain/progression/gifting.js'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'

import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

export { isGiftKey } from '../../../../src/domain/progression/gifting.js'

const digestPattern = /^[a-f0-9]{64}$/

export class GiftUnavailableError extends HttpError {
  constructor() { super(HTTP_STATUS.gone, 'Gift is no longer available.') }
}

export type GiftReceiptKind = 'vehicle-gift' | 'outfit-gift' | 'reaction-gift' | 'paint-gift' | 'shop-gift'

export interface GiftReceipt {
  readonly kind: GiftReceiptKind
  readonly id: string
  readonly userId: string
  readonly key: string
  readonly issuedAt: number
  readonly expiresAt: number
  readonly message?: string
  readonly status: 'issued' | 'claimed' | 'already-owned' | 'revoked'
  readonly claimedAt?: number
  readonly revokedAt?: number
}

/** One identity per recipient, independent of reward family. */
export function giftId(key: string): string {
  if (!isGiftKey(key)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift identity.')
  return `gift:${key}`
}

export function requireGiftKind(row: GiftReceipt, kind: GiftReceiptKind): void {
  if (row.kind === kind) return
  if (row.kind === 'vehicle-gift' || row.kind === 'outfit-gift' || row.kind === 'reaction-gift' || row.kind === 'paint-gift' || row.kind === 'shop-gift')
    throw new HttpError(HTTP_STATUS.conflict, 'Gift identity was already used for another reward.')
  throw new Error('Invalid stored gift kind.')
}
export function isGiftEvidenceDigest(value: unknown): value is string {
  return typeof value === 'string' && digestPattern.test(value)
}
export function isGiftTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function normalizeGiftMessage(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift message.')
  const message = value.trim()
  if (!message || message.length > MAX_GIFT_MESSAGE_LENGTH)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift message.')
  return message
}

function validMessage(value: unknown): boolean {
  return value === undefined || (typeof value === 'string' && value.length > 0 &&
    value.length <= MAX_GIFT_MESSAGE_LENGTH && value.trim() === value)
}

function validClaim(row: GiftReceipt): boolean {
  if (row.status === 'issued') return row.claimedAt === undefined && row.revokedAt === undefined
  if (row.status === 'revoked') return row.claimedAt === undefined && isGiftTimestamp(row.revokedAt) &&
    row.revokedAt >= row.issuedAt && row.revokedAt < row.expiresAt
  return (row.status === 'claimed' || row.status === 'already-owned') && row.revokedAt === undefined &&
    isGiftTimestamp(row.claimedAt) && row.claimedAt >= row.issuedAt && row.claimedAt < row.expiresAt
}
export function validGiftWindow(row: GiftReceipt): boolean {
  return isGiftTimestamp(row.issuedAt) && isGiftTimestamp(row.expiresAt) &&
    row.expiresAt === row.issuedAt + INBOX_RETENTION_MS && validMessage(row.message) && validClaim(row)
}
export function validGiftIssuance(now: number, digest: unknown): boolean {
  return isGiftTimestamp(now) && isGiftTimestamp(now + INBOX_RETENTION_MS) && isGiftEvidenceDigest(digest)
}
