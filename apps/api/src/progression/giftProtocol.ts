import type { GiftProtocolVersion } from '../../../../src/domain/progression/gifting.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

export function giftProtocolVersion(query: URLSearchParams | undefined, allowMissing = false): GiftProtocolVersion {
  const versions = query?.getAll('v') ?? []
  if (allowMissing && versions.length === 0) return 1
  if (versions.length === 1 && versions[0] === '1') return 1
  if (versions.length === 1 && versions[0] === '2') return 2
  throw new HttpError(HTTP_STATUS.badRequest, 'Gift protocol version 1 or 2 is required.')
}
