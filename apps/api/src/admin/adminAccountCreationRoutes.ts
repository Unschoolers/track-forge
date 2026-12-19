import { freshAccountCreationSettings, updateAccountCreationSettings } from '../auth/accountCreationConfig.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError, readBody, response } from '../http/http.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { createAdminRouteHandler } from './adminRoute.js'

const MAX_POLICY_BODY_CHARS = 4_096
const POLICY_FIELDS = ['expectedRevision', 'rules'] as const

export const adminAccountCreationHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'],
  errorMessage: 'Account creation policy unavailable.',
  async handle(request, _context, origin) {
    const config = getConfig()
    if (request.method === 'GET') return response(HTTP_STATUS.ok, await freshAccountCreationSettings(config), origin)
    const body = await readBody(request, MAX_POLICY_BODY_CHARS)
    if (Object.keys(body).length !== POLICY_FIELDS.length || POLICY_FIELDS.some(field => !Object.hasOwn(body, field)))
      throw new HttpError(HTTP_STATUS.badRequest, 'Invalid account creation policy.')
    return response(HTTP_STATUS.ok, await updateAccountCreationSettings(config, body.expectedRevision, body.rules), origin)
  },
})

registerHttp('trackForgeAdminAccountCreationPolicy', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/account-creation-policy', handler: adminAccountCreationHandler })
