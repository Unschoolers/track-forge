import type { GiftProtocolVersion } from '../../../../src/domain/progression/gifting.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { GiftUnavailableError } from './giftReceipt.js'

export function giftProtocolVersion(query: URLSearchParams | undefined, allowMissing = false): GiftProtocolVersion {
  const versions = query?.getAll('v') ?? []
  if (allowMissing && versions.length === 0) return 1
  if (versions.length === 1 && versions[0] === '1') return 1
  if (versions.length === 1 && versions[0] === '2') return 2
  throw new HttpError(HTTP_STATUS.badRequest, 'Gift protocol version 1 or 2 is required.')
}

/** V2 reserves Gone for account deletion. Legacy claims retain their status. */
export function giftProtocolErrorStatus(version: GiftProtocolVersion, error: HttpError): number {
  return version === 2 && error instanceof GiftUnavailableError ? HTTP_STATUS.notFound : error.status
}
