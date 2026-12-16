import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { type HttpRequest, type InvocationContext } from '@azure/functions'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { gameUser } from '../auth/auth.js'
import { getConfig } from '../infrastructure/config.js'
import { resolveCupConfiguration } from './weeklyCupResolution.js'
import { activeCupWeek, withEffectiveCupWindow } from './cupEffectiveSchedule.js'
import { allowedOrigin, HttpError, response } from '../http/http.js'

function requestedWeek(request: HttpRequest, current: number): number {
  const raw = request.query.get('week')
  const week = raw === null ? current : Number(raw)
  if (!isWeeklyCupId(week) || week > current || (raw !== null && raw !== String(week)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid or unpublished Cup week.')
  return week
}

/** The selected stored manifest is authoritative; legacy weeks retain their bundled identity. */
export async function weeklyCupConfigurationHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const config = getConfig()
    await gameUser(request, config.googleClientId)
    const current = await activeCupWeek(config, Date.now())
    if (!isWeeklyCupId(current)) throw new HttpError(HTTP_STATUS.notFound, 'Weekly Cup unavailable.')
    const selection = await resolveCupConfiguration(config, requestedWeek(request, current))
    return response(HTTP_STATUS.ok, await withEffectiveCupWindow(config, selection), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Weekly Cup configuration unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Weekly Cup configuration unavailable.' }, origin)
  }
}

registerHttp('trackForgeWeeklyCupConfiguration', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/weekly-cup', handler: weeklyCupConfigurationHandler })
