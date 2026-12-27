import type { HttpRequest, InvocationContext } from '@azure/functions'
import { gamePrincipal } from '../auth/auth.js'
import { requireRehearsalOwner } from '../progression/rehearsalOwner.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logHttpHandlerFailure } from '../infrastructure/httpFailureTelemetry.js'
import { getConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { ReplayProofRejected } from '../verification/replayErrors.js'
import { readRehearsal } from '../progression/rehearsalStore.js'
import { cupAttemptResponse } from './cupAttemptLimits.js'
import { MAX_REPLAY_BYTES } from '../verification/replayContract.js'
import { decodeCupAttemptCommand } from './cupAttemptCommand.js'
import { rehearsalCupCourse, rehearsalCupSelection, rehearsalCupWeek } from './rehearsalCupSelection.js'
import { rehearsalCupCommand } from './rehearsalCupService.js'

const MAX_BODY_CHARS = MAX_REPLAY_BYTES + 16_384

type Resource = 'selection' | 'course' | 'attempt'

export function rehearsalCupHandler(resource: Resource) {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (request.method !== (resource === 'attempt' ? 'POST' : 'GET'))
        throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
      if (process.env.TRACKFORGE_ENABLED !== 'true')
        throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
      const config = getConfig()
      const principal = await gamePrincipal(request, config.googleClientId)
      await requireRehearsalOwner(config, principal)
      const runId = request.params.runId
      if (!runId) throw new HttpError(HTTP_STATUS.badRequest, 'Missing rehearsal run.')
      if (resource === 'attempt') {
        const command = decodeCupAttemptCommand(await readBody(request, MAX_BODY_CHARS))
        const result = await rehearsalCupCommand(config, { userId: principal.userId, runId }, command)
        await readRehearsal(config, principal.userId, runId, Date.now())
        return response(HTTP_STATUS.ok, cupAttemptResponse(result, request.query), origin)
      }
      // Even read-only content requires the active, owner-bound run.
      await readRehearsal(config, principal.userId, runId, Date.now())
      const week = rehearsalCupWeek(request.query.get('week'))
      const result = resource === 'selection' ? await rehearsalCupSelection(config, week) :
        await rehearsalCupCourse(config, week, request.query.get('revision'), request.query.get('trackId'))
      await readRehearsal(config, principal.userId, runId, Date.now())
      return response(HTTP_STATUS.ok, result, origin)
    } catch (error) {
      if (error instanceof ReplayProofRejected) return response(HTTP_STATUS.badRequest, { error: error.message }, origin)
      logHttpHandlerFailure(context, 'Rehearsal Cup unavailable', error)
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Rehearsal Cup unavailable. Retry the same session.' }, origin)
    }
  }
}

for (const resource of ['selection', 'course', 'attempt'] as const) {
  const suffix = resource === 'selection' ? '' : `/${resource}`
  registerHttp(`trackForgeRehearsalCup${resource}`, { methods: [resource === 'attempt' ? 'POST' : 'GET', 'OPTIONS'],
    authLevel: 'anonymous', route: `trackforge/rehearsal/{runId}/weekly-cup${suffix}`, handler: rehearsalCupHandler(resource) })
}

