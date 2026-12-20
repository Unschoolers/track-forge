import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { logOperationFailure } from '../infrastructure/operationFailureTelemetry.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { MAX_TRACK_CHARS } from '../tracks/trackBackup.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { gameUser } from '../auth/auth.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { authorizeDriverRace, recordDriverFinish, readDriverReceipt } from './driverProgressRepository.js'
import { decodeCareerStart, decodeCareerFinish, raceId } from './careerRaceCommands.js'


type Action = 'start' | 'finish' | 'receipt'

async function start(config: ApiConfig, owner: string, body: Record<string, unknown>, now: number) {
  const ticket = await authorizeDriverRace(config, owner, await decodeCareerStart(body), now)
  return { raceId: ticket.id }
}

function finish(config: ApiConfig, owner: string, body: Record<string, unknown>, now: number) {
  const command = decodeCareerFinish(body)
  return recordDriverFinish(config, owner, command.id, command.finish, now)
}

export function driverRaceHandler(action: Action) {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.serviceUnavailable, { error: 'Cloud service temporarily unavailable.' }, origin)
      const config = getConfig()
      const owner = await gameUser(request, config.googleClientId)
      const now = Date.now()
      if (action === 'receipt') return response(HTTP_STATUS.ok, await readDriverReceipt(config, owner, raceId(request.query.get('raceId'))), origin)
      const body = await readBody(request, action === 'start' ? MAX_TRACK_CHARS * 2 + 1024 : 16384)
      const result = action === 'start' ? await start(config, owner, body, now) : await finish(config, owner, body, now)
      return response(HTTP_STATUS.ok, result, origin)
    } catch (error) {
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      logBackendException(context, 'Career race request failed', error)
      logOperationFailure(context, action === 'start' ? 'authorization' : action, error)
      return response(HTTP_STATUS.internalServerError, { error: 'Career race unavailable.' }, origin)
    }
  }
}

for (const action of ['start', 'finish', 'receipt'] as const) {
  registerHttp(`trackForgeDriver${action}`, {
    methods: [action === 'receipt' ? 'GET' : 'POST', 'OPTIONS'], authLevel: 'anonymous',
    route: `trackforge/driver-${action}`, handler: driverRaceHandler(action),
  })
}
