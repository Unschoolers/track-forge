import { HTTP_STATUS } from '../http/httpStatus.js'
import { app } from '@azure/functions'
import { createAdminRouteHandler } from './adminRoute.js'
import { response } from '../http/http.js'

export const adminHealthHandler = createAdminRouteHandler({ methods: ['GET'], errorMessage: 'Health check unavailable.', handle: (_request, _context, origin) => response(HTTP_STATUS.ok, { status: 'ok', checkedAt: Date.now() }, origin) })

app.http('trackForgeAdminHealth', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/health', handler: adminHealthHandler })
