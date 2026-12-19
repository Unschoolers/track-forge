import type { HttpRequest, InvocationContext } from '@azure/functions'
import { getConfig } from '../infrastructure/config.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { requireCurrentClient } from './clientVersion.js'
import { admitGuestRequest, guestAdmissionStore } from './guestAdmission.js'
import { guestRecoveryStore, recoverGuest } from './guestRecovery.js'
import { accountCreationAdmission } from './accountCreationPolicy.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'

/** The recovery secret never enters logs. */
export async function guestAcquireHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true' || process.env.TRACKFORGE_SESSIONS_ENABLED !== 'true')
      throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Guest sign-in temporarily unavailable.')
    requireCurrentClient(request)
    const body = await readBody(request, 1024)
    if (Object.keys(body).length !== 2 || typeof body.secret !== 'string' || typeof body.expectedUserId !== 'string')
      throw new HttpError(HTTP_STATUS.badRequest, 'Invalid guest recovery request.')
    const config = getConfig()
    const now = Date.now()
    await admitGuestRequest(guestAdmissionStore(config), now)
    const session = await recoverGuest(guestRecoveryStore(config), body.secret, body.expectedUserId, now, accountCreationAdmission(config, request, 'guest'))
    return response(HTTP_STATUS.ok, session, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    // The shared logger emits only allowlisted, redacted diagnostics.
    logBackendException(context, 'Guest session acquisition failed', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Guest sign-in temporarily unavailable.' }, origin)
  }
}

registerHttp('trackForgeGuestSession', {
  methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/session/guest', handler: guestAcquireHandler,
})
