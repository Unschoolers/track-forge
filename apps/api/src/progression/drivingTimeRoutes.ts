import type { HttpRequest, InvocationContext } from '@azure/functions'
import { gamePrincipal } from '../auth/auth.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { decodeDrivingMinutes } from './drivingTime.js'
import { recordDrivingTime } from './drivingTimeStore.js'

const MAX_BODY_CHARS = 1024

export async function drivingTimeHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.notFound, { error: 'Not found.' }, origin)
    const config = getConfig()
    const principal = await gamePrincipal(request, config.googleClientId)
    const body = await readBody(request, MAX_BODY_CHARS)
    const now = Date.now()
    let minutes: ReturnType<typeof decodeDrivingMinutes>
    try { minutes = decodeDrivingMinutes(body, now) }
    catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid driving time.') }
    await recordDrivingTime(config, principal.userId, minutes, now)
    return response(HTTP_STATUS.noContent, undefined, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Driving time unavailable', error)
    return response(HTTP_STATUS.internalServerError, { error: 'Driving time unavailable.' }, origin)
  }
}

registerHttp('trackForgeDrivingTime', {
  methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/driving-time', handler: drivingTimeHandler,
})
