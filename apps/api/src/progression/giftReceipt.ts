import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'

import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

const giftKeyPattern = /^[a-f0-9]{32}$/
const digestPattern = /^[a-f0-9]{64}$/

export type GiftReceiptKind = 'vehicle-gift' | 'outfit-gift' | 'reaction-gift' | 'paint-gift'

export interface GiftReceipt {
  readonly kind: GiftReceiptKind
  readonly id: string
  readonly userId: string
  readonly key: string
  readonly issuedAt: number
  readonly expiresAt: number
  readonly status: 'issued' | 'claimed' | 'already-owned'
  readonly claimedAt?: number
}

export function isGiftKey(value: unknown): value is string {
  return typeof value === 'string' && giftKeyPattern.test(value)
}
/** One identity per recipient, independent of reward family. */
export function giftId(key: string): string {
  if (!isGiftKey(key)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid gift identity.')
  return `gift:${key}`
}

export function requireGiftKind(row: GiftReceipt, kind: GiftReceiptKind): void {
  if (row.kind === kind) return
  if (row.kind === 'vehicle-gift' || row.kind === 'outfit-gift' || row.kind === 'reaction-gift' || row.kind === 'paint-gift')
    throw new HttpError(HTTP_STATUS.conflict, 'Gift identity was already used for another reward.')
  throw new Error('Invalid stored gift kind.')
}
export function isGiftEvidenceDigest(value: unknown): value is string {
  return typeof value === 'string' && digestPattern.test(value)
}
export function isGiftTimestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function validClaim(row: GiftReceipt): boolean {
  if (row.status === 'issued') return row.claimedAt === undefined
  return (row.status === 'claimed' || row.status === 'already-owned') && isGiftTimestamp(row.claimedAt) &&
    row.claimedAt >= row.issuedAt && row.claimedAt < row.expiresAt
}
export function validGiftWindow(row: GiftReceipt): boolean {
  return isGiftTimestamp(row.issuedAt) && isGiftTimestamp(row.expiresAt) &&
    row.expiresAt === row.issuedAt + INBOX_RETENTION_MS && validClaim(row)
}
export function validGiftIssuance(now: number, digest: unknown): boolean {
  return isGiftTimestamp(now) && isGiftTimestamp(now + INBOX_RETENTION_MS) && isGiftEvidenceDigest(digest)
}
