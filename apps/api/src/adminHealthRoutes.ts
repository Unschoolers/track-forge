import { app } from '@azure/functions'
import { createAdminRouteHandler } from './adminRoute.js'
import { response } from './http.js'

export const adminHealthHandler = createAdminRouteHandler({ methods: ['GET'], errorMessage: 'Health check unavailable.', handle: (_request, _context, origin) => response(200, { status: 'ok', checkedAt: Date.now() }, origin) })

app.http('trackForgeAdminHealth', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/health', handler: adminHealthHandler })
