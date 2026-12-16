import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { logOperationFailure } from '../infrastructure/operationFailureTelemetry.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { type HttpRequest, type InvocationContext } from '@azure/functions'
import { isCarId } from '../../../../src/domain/carId.js'
import { isDifficultyId, isGhostOrigin } from '../../../../src/domain/race/ghostRaceConditions.js'
import { isDriverXpCourseLengthEligible } from '../../../../src/domain/progression/driverXp.js'
import { MAX_TRACK_CHARS } from '../tracks/trackBackup.js'
import { getConfig, type ApiConfig } from '../infrastructure/config.js'
import { gameUser } from '../auth/auth.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { validateCareerTrack } from '../tracks/publicationValidation.js'
import { authorizeDriverRace, recordDriverFinish, readDriverReceipt } from './driverProgressRepository.js'

import type { DriverRaceSetup } from './driverProgress.js'

type Action = 'start' | 'finish' | 'receipt'

function positiveTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function ghostEvidence(body: Record<string, unknown>, mode: DriverRaceSetup['mode'], personalGhost: boolean) {
  const { ghostOrigin, ghostTime, personalGhostTime } = body
  if (ghostOrigin !== undefined && (!isGhostOrigin(ghostOrigin) || mode !== 'ghost' || (ghostOrigin === 'personal') !== personalGhost))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career ghost origin.')
  if (ghostTime !== undefined && (mode !== 'ghost' || !positiveTime(ghostTime)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career ghost time.')
  if (personalGhostTime !== undefined && (ghostOrigin !== 'creator' || !positiveTime(ghostTime) || !positiveTime(personalGhostTime)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career personal ghost target.')
  return { ...(personalGhostTime !== undefined ? { personalGhostTime } : {}),
    ...(ghostOrigin !== undefined ? { ghostOrigin } : {}), ...(ghostTime !== undefined ? { ghostTime } : {}) }
}

async function start(config: ApiConfig, owner: string, body: Record<string, unknown>, now: number) {
  const { content, car, difficulty, mode, personalGhost, laps } = body
  if (typeof content !== 'string' || content.length > MAX_TRACK_CHARS ||
      !isCarId(car) || !isDifficultyId(difficulty) ||
      (mode !== 'normal' && mode !== 'ghost' && mode !== 'time-trial') ||
      typeof personalGhost !== 'boolean' || (personalGhost && mode !== 'ghost') ||
      typeof laps !== 'number' || !Number.isInteger(laps) || laps < 1 || laps > 20)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career race setup.')
  const evidence = ghostEvidence(body, mode, personalGhost)
  const validated = await validateCareerTrack(content)
  if (!validated.valid) throw new HttpError(HTTP_STATUS.badRequest, validated.reason)
  if (!isDriverXpCourseLengthEligible(validated.length)) throw new HttpError(HTTP_STATUS.badRequest, 'Career requires a course at least 3,000 units long.')
  if (validated.routeKind === 'point-to-point' && laps !== 1) throw new HttpError(HTTP_STATUS.badRequest, 'Stage requires one run.')
  // Deliberately generous maximum average speed accommodates tuned cars and descents.
  const minimumElapsedMs = Math.max(10_000, Math.floor(validated.length * laps / 500 * 1000))
  const ticket = await authorizeDriverRace(config, owner, { course: validated.course, masteryEligible: true,
    car, difficulty, mode, personalGhost, minimumElapsedMs,
    ...evidence }, now)
  return { raceId: ticket.id }
}

function raceId(value: unknown): string {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career race identifier.')
  return value
}

function finish(config: ApiConfig, owner: string, body: Record<string, unknown>, now: number) {
  const { elapsedMs, competitiveWin, recoveryFree, ghostBeaten } = body
  if (typeof elapsedMs !== 'number' || !Number.isSafeInteger(elapsedMs) || typeof competitiveWin !== 'boolean' ||
      typeof recoveryFree !== 'boolean' || typeof ghostBeaten !== 'boolean') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career race result.')
  const { playerTime } = body
  if (playerTime !== undefined && (!positiveTime(playerTime) || Math.ceil(playerTime * 1000) !== elapsedMs))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career player time.')
  return recordDriverFinish(config, owner, raceId(body.raceId), { elapsedMs, competitiveWin, recoveryFree, ghostBeaten,
    ...(playerTime !== undefined ? { playerTime } : {}) }, now)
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
