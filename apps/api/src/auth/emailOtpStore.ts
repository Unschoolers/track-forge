import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'

export const EMAIL_OTP_TTL_SECONDS = 600
export const EMAIL_OTP_ATTEMPTS = 5
const KIND = 'email-otp-challenge-v1'
const HASH = /^[a-f0-9]{64}$/

export interface EmailOtpRow {
  id: string
  kind: typeof KIND
  nonce: string
  digest: string
  issuedAt: number
  expiresAt: number
  attempts: number
  consumed: boolean
  ttl: number
}
export interface StoredEmailOtp extends EmailOtpRow { etag: string }
export interface EmailOtpStore {
  read(id: string): Promise<StoredEmailOtp | null>
  write(row: EmailOtpRow, etag: string | null): Promise<boolean>
}
export function emailOtpRow(fields: Omit<EmailOtpRow, 'kind' | 'ttl'>): EmailOtpRow {
  const { id, nonce, digest, issuedAt, expiresAt, attempts, consumed } = fields
  return { id, nonce, digest, issuedAt, expiresAt, attempts, consumed, kind: KIND, ttl: EMAIL_OTP_TTL_SECONDS }
}
function validTiming(row: Record<string, unknown>): row is Record<string, unknown> & Pick<EmailOtpRow, 'issuedAt' | 'expiresAt'> {
  return typeof row.issuedAt === 'number' && Number.isSafeInteger(row.issuedAt) && row.issuedAt >= 0 &&
    typeof row.expiresAt === 'number' && Number.isSafeInteger(row.expiresAt) && row.expiresAt > row.issuedAt
}
function validChallenge(row: Record<string, unknown>): row is Record<string, unknown> & Pick<EmailOtpRow, 'nonce' | 'digest' | 'attempts' | 'consumed'> {
  return typeof row.nonce === 'string' && HASH.test(row.nonce) && typeof row.digest === 'string' && HASH.test(row.digest) &&
    typeof row.attempts === 'number' && Number.isInteger(row.attempts) && row.attempts >= 0 && row.attempts <= EMAIL_OTP_ATTEMPTS &&
    typeof row.consumed === 'boolean'
}
function parseRow(value: unknown, id: string): StoredEmailOtp {
  if (!value || typeof value !== 'object') throw new Error('Invalid stored email challenge.')
  const row = value as Record<string, unknown>
  if (row.id !== id || row.kind !== KIND || !validTiming(row) || !validChallenge(row) ||
      row.ttl !== EMAIL_OTP_TTL_SECONDS || typeof row._etag !== 'string' || !row._etag)
    throw new Error('Invalid stored email challenge.')
  return { id, kind: KIND, nonce: row.nonce, digest: row.digest, issuedAt: row.issuedAt, expiresAt: row.expiresAt,
    attempts: row.attempts, consumed: row.consumed, ttl: EMAIL_OTP_TTL_SECONDS, etag: row._etag }
}
export function cosmosEmailOtpStore(config: ApiConfig): EmailOtpStore {
  const container = cosmosContainer(config, 'sessions')
  return {
    async read(id) {
      try {
        const { resource } = await withCosmosRetry(() => container.item(id, id).read())
        return resource ? parseRow(resource, id) : null
      } catch (error) {
        if (isNotFoundError(error)) return null
        throw error
      }
    },
    async write(row, etag) {
      try {
        if (etag === null) await container.items.create(row)
        else await container.item(row.id, row.id).replace(row, { accessCondition: { type: 'IfMatch', condition: etag } })
        return true
      } catch (error) {
        if (isConflictError(error) || isPreconditionFailedError(error) || isNotFoundError(error)) return false
        throw error
      }
    },
  }
}
