import { registerHttp } from '../../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../../infrastructure/backendException.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN, authorizeModerator } from '../adminIdentity.js'
import { getConfig } from '../../infrastructure/config.js'
import { HttpError, readBody, response } from '../../http/http.js'
import { previewEarlyCupAdvance } from './adminCupAdvancePreview.js'
import { executeEarlyCupAdvance } from './adminCupAdvance.js'
import { reschedulePublishedCup } from './adminPartitionedCupReschedule.js'
import { editActiveCupEnd } from './adminCupEndEdit.js'

export async function adminCupAdvanceHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(HTTP_STATUS.forbidden, 'Origin not allowed.')
    origin = ADMIN_ORIGIN
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    await authorizeModerator(request)
    const config = getConfig()
    if (request.method === 'GET') return response(HTTP_STATUS.ok, await previewEarlyCupAdvance(config, Date.now()), origin)
    if (request.method === 'POST') {
      const body = await readBody(request, 4096)
      const result = body.action === 'reschedule-published' ? await reschedulePublishedCup(config, body) :
        body.action === 'edit-end-date' ? await editActiveCupEnd(config, body) : await executeEarlyCupAdvance(config, body)
      return response(HTTP_STATUS.ok, result, origin)
    }
    throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Cup advance unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Cup advance unavailable. Refresh the calendar before retrying.' }, origin)
  }
}
registerHttp('trackForgeAdminCupAdvance', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/cup-advance', handler: adminCupAdvanceHandler })
