import type { HttpRequest, InvocationContext } from '@azure/functions'
import { gameUser } from '../auth/auth.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logOperationFailure } from '../infrastructure/operationFailureTelemetry.js'
import {
  decodeDriverDriftFinish, decodeDriverDriftStart, DRIFT_FINISH_BODY_CHARS, DRIFT_START_BODY_CHARS,
} from './driverDriftCommands.js'
import { authorizeDriverDrift, recordDriverDriftFinish } from './driverDriftRepository.js'

type Action = 'start' | 'finish'

export function driverDriftHandler(action: Action) {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
      const config = getConfig()
      const owner = await gameUser(request, config.googleClientId)
      const now = Date.now()
      const body = await readBody(request, action === 'start' ? DRIFT_START_BODY_CHARS : DRIFT_FINISH_BODY_CHARS)
      const result = action === 'start'
        ? await authorizeDriverDrift(config, owner, decodeDriverDriftStart(body), now)
        : await recordDriverDriftFinish(config, owner, decodeDriverDriftFinish(body), now)
      return response(HTTP_STATUS.ok, result, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      logBackendException(context, 'Solo Drift request failed', error)
      logOperationFailure(context, action === 'start' ? 'authorization' : action, error)
      return response(HTTP_STATUS.internalServerError, { error: 'Solo Drift unavailable.' }, origin)
    }
  }
}

for (const action of ['start', 'finish'] as const) {
  registerHttp(`trackForgeDriverDrift${action}`, {
    methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
    route: `trackforge/driver-drift-${action}`, handler: driverDriftHandler(action),
  })
}
