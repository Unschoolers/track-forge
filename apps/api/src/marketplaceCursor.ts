import { HTTP_STATUS } from './httpStatus.js'
import { HttpError } from './http.js'

/** Cursor contract shared by player and owner catalog routes. JSON escaping may expand a
 * valid cursor up to sixfold (e.g. control characters), so body limits must account for it. */
export const MAX_MARKETPLACE_CURSOR_LENGTH = 8192
export const MAX_MARKETPLACE_CURSOR_JSON_LENGTH = MAX_MARKETPLACE_CURSOR_LENGTH * 6 + 1024

export function readMarketplaceCursor(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string' || value.length > MAX_MARKETPLACE_CURSOR_LENGTH) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid marketplace cursor.')
  }
  return value
}
