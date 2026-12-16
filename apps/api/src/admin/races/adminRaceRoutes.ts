import { registerHttp } from '../../infrastructure/monitoredFunctions.js'
import { validDriverCourse } from '../../../../../src/domain/progression/driverXp.js'
import { createAdminRouteHandler } from '../adminRoute.js'
import { resolveChallengeRecipient, registeredPlayerName } from '../../auth/playerNames.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { HttpError, readBody, response } from '../../http/http.js'
import { getConfig, type ApiConfig } from '../../infrastructure/config.js'
import { readProgress } from '../../progression/repository.js'
import { listRaceEvidence, raceEvidence, type RaceFilters } from './raceEvidence.js'

const MAX_BODY_CHARS = 1024
const MAX_ACCOUNT_LENGTH = 128
const RACE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const CURSOR = /^[0-9a-f]{64}$/

function lookupOwner(config: ApiConfig, body: Record<string, unknown>): Promise<string | null> {
  if (typeof body.value !== 'string' || !body.value.trim() || body.value.length > MAX_ACCOUNT_LENGTH)
    throw new HttpError(HTTP_STATUS.badRequest, 'Enter a player ID or exact display name.')
  if (body.mode === 'name') return resolveChallengeRecipient(config, body.value)
  if (body.mode === 'id' && /^[0-9]+$/.test(body.value)) return Promise.resolve(body.value)
  throw new HttpError(HTTP_STATUS.badRequest, 'Enter a valid player lookup.')
}

function filters(body: Record<string, unknown>): RaceFilters & { cursor?: string } {
  const { course, raceMode, cursor } = body
  if (course !== undefined && !validDriverCourse(course)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid course identity.')
  if (raceMode !== undefined && raceMode !== 'normal' && raceMode !== 'ghost' && raceMode !== 'time-trial')
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career race mode.')
  if (cursor !== undefined && (typeof cursor !== 'string' || !CURSOR.test(cursor)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid race history cursor.')
  return { ...(course !== undefined ? { course } : {}), ...(raceMode !== undefined ? { mode: raceMode } : {}),
    ...(cursor !== undefined ? { cursor } : {}) }
}

function detailId(body: Record<string, unknown>): string {
  if (typeof body.raceId !== 'string' || !RACE_ID.test(body.raceId))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Career race identifier.')
  return body.raceId
}

type Action = 'list' | 'detail'

function validateKeys(body: Record<string, unknown>, action: Action): void {
  const allowed = action === 'list' ? ['mode', 'value', 'course', 'raceMode', 'cursor'] : ['mode', 'value', 'raceId']
  if (Object.keys(body).some(key => !allowed.includes(key))) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid race inspector request.')
}

export function adminRaceHandler(action: Action) {
  return createAdminRouteHandler({
    methods: ['POST'],
    errorMessage: 'Race evidence unavailable.',
    handle: async (request, _context, origin) => {
      if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
      const body = await readBody(request, MAX_BODY_CHARS)
      validateKeys(body, action)
      const raceId = action === 'detail' ? detailId(body) : undefined
      const query = action === 'list' ? filters(body) : {}
      const config = getConfig()
      const owner = await lookupOwner(config, body)
      if (!owner) throw new HttpError(HTTP_STATUS.notFound, 'Player not found.')
      const stored = await readProgress(config, owner)
      if (!stored) throw new HttpError(HTTP_STATUS.notFound, 'Player not found.')
      const now = Date.now()
      const evidence = raceId === undefined
        ? listRaceEvidence(stored.driverProgress, { owner, ...query }, now)
        : raceEvidence(stored.driverProgress, raceId, now)
      const displayName = await registeredPlayerName(config, owner)
      return response(HTTP_STATUS.ok, { displayName, ...evidence }, origin)
    },
  })
}

for (const action of ['list', 'detail'] as const) {
  registerHttp(`trackForgeAdminRaces${action}`, {
    methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: `trackforge/admin/races/${action}`, handler: adminRaceHandler(action),
  })
}
