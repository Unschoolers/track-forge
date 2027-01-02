import { ADMIN_ACTION_SEARCH_LIMIT, isAdminActionCategory } from '../../../../src/domain/admin/actionHistory.js'
import { HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { isAdminActionCursor, readAdminActions } from './adminActionHistory.js'
import { createAdminRouteHandler } from './adminRoute.js'

const MAX_FILTER_CHARS = 1_536

function historyFilter(body: Record<string, unknown>) {
  const { category, search, cursor } = body
  if (Object.keys(body).some(key => key !== 'category' && key !== 'search' && key !== 'cursor') ||
    (category !== undefined && !isAdminActionCategory(category)) ||
    (search !== undefined && (typeof search !== 'string' || search.length > ADMIN_ACTION_SEARCH_LIMIT)) ||
    (cursor !== undefined && !isAdminActionCursor(cursor)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid action history filters.')
  return { category, search: search?.trim() ?? '', cursor }
}

export const adminActionHistoryHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'], errorMessage: 'Action history is unavailable. Refresh and try again.',
  async handle(request, _context, origin) {
    const filter = historyFilter(request.method === 'POST' ? await readBody(request, MAX_FILTER_CHARS) : {})
    return response(HTTP_STATUS.ok, await readAdminActions(filter), origin)
  },
})

registerHttp('trackForgeAdminActionHistory', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/action-history', handler: adminActionHistoryHandler })
