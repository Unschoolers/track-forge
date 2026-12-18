import { createHash } from 'node:crypto'
import { resolveChallengeRecipient } from '../auth/playerNames.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { normalizeDisplayName } from '../../../../src/domain/track/trackCreator.js'

export type GiftRecipientLookup = { mode: 'name' | 'id'; value: string }

/** An opaque binding to the immutable subject. Authorization is enforced separately. */
export function giftRecipientToken(subject: string): string {
  return createHash('sha256').update('trackforge:admin-gift-recipient:v1:').update(subject).digest('hex')
}

export function resolveGiftRecipient(config: ApiConfig, mode: unknown, value: unknown): Promise<string | null> {
  if (typeof value !== 'string' || value.length > 128)
    throw new HttpError(HTTP_STATUS.badRequest, 'Enter a player ID or exact display name.')
  if (mode === 'name') {
    const name = normalizeDisplayName(value)
    if (!name || name.toLowerCase() === 'track forge')
      throw new HttpError(HTTP_STATUS.badRequest, 'Enter a valid display name.')
    return resolveChallengeRecipient(config, value)
  }
  if (mode === 'id' && /^[0-9]{1,128}$/.test(value)) return Promise.resolve(value)
  throw new HttpError(HTTP_STATUS.badRequest, 'Enter a valid numeric player ID or exact display name.')
}
