import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'

export function studioCursor(query: URLSearchParams): string | undefined {
  const cursors = query.getAll('cursor')
  if (cursors.length > 1 || (cursors.length === 1 && (!cursors[0] || cursors[0].length > 8192)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Content Studio cursor.')
  return cursors[0]
}
