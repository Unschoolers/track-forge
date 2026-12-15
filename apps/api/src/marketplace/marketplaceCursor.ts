import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { MAX_MARKETPLACE_CURSOR_LENGTH } from '../../../../src/domain/track/trackDiscovery.js'
export { MAX_MARKETPLACE_CURSOR_LENGTH } from '../../../../src/domain/track/trackDiscovery.js'

/** Cursor contract shared by player and owner catalog routes. JSON escaping may expand a
 * valid cursor up to sixfold (e.g. control characters), so body limits must account for it. */
const MAX_JSON_ESCAPE_EXPANSION = 6
const CURSOR_REQUEST_OVERHEAD_CHARS = 1024
export const MAX_MARKETPLACE_CURSOR_JSON_LENGTH = MAX_MARKETPLACE_CURSOR_LENGTH * MAX_JSON_ESCAPE_EXPANSION + CURSOR_REQUEST_OVERHEAD_CHARS

export function readMarketplaceCursor(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || value.length > MAX_MARKETPLACE_CURSOR_LENGTH) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid marketplace cursor.')
  }
  return value
}
