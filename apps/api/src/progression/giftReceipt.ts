import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'

const giftKeyPattern = /^[a-f0-9]{32}$/
const digestPattern = /^[a-f0-9]{64}$/

export interface GiftReceipt {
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
