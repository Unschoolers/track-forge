import { recordAdminAction } from '../adminActionHistory.js'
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

const MAX_SCHEDULE_CHARS = 4_096

async function changeCupSchedule(config: ReturnType<typeof getConfig>, request: HttpRequest, context: InvocationContext, origin: string) {
  const body = await readBody(request, MAX_SCHEDULE_CHARS)
  if (body.action === 'reschedule-published') {
    const result = await reschedulePublishedCup(config, body)
    await recordAdminAction(context, 'cup-rescheduled', [result.week, result.revision, result.startsAt])
    return response(HTTP_STATUS.ok, result, origin)
  }
  if (body.action === 'edit-end-date') {
    const result = await editActiveCupEnd(config, body)
    if (body.expectedEnd !== result.endsAt) await recordAdminAction(context, 'cup-end-changed', [result.week, result.revision, result.endsAt])
    return response(HTTP_STATUS.ok, result, origin)
  }
  const result = await executeEarlyCupAdvance(config, body)
  await recordAdminAction(context, 'cup-advanced', [result.previous.week, result.previous.revision, result.next.revision], result.next.startsAt)
  return response(HTTP_STATUS.ok, result, origin)
}

export async function adminCupAdvanceHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(HTTP_STATUS.forbidden, 'Origin not allowed.')
    origin = ADMIN_ORIGIN
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    await authorizeModerator(request)
    const config = getConfig()
    if (request.method === 'GET') return response(HTTP_STATUS.ok, await previewEarlyCupAdvance(config, Date.now()), origin)
    if (request.method === 'POST') return await changeCupSchedule(config, request, context, origin)
    throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Cup advance unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Cup advance unavailable. Refresh the calendar before retrying.' }, origin)
  }
}
registerHttp('trackForgeAdminCupAdvance', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/cup-advance', handler: adminCupAdvanceHandler })
