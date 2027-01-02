import { RankedProofTiming } from './rankedProofTiming.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logHttpHandlerFailure } from '../infrastructure/httpFailureTelemetry.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { gameUser, registeredGameUser } from '../auth/auth.js'
import { getConfig } from '../infrastructure/config.js'
import { allowedOrigin, HttpError, response, retryResponse } from '../http/http.js'
import { isDigest } from '../tracks/trackBackup.js'
import { MAX_REPLAY_BYTES } from '../verification/replayContract.js'
import { isCarId } from '../../../../src/domain/carId.js'
import { publicRankedRace } from './publicRankedRaceFactory.js'
import { ownedTrackRace } from './ownedTrackRaceFactory.js'
import { rankedIssueAdmission } from './rankedAdmission.js'
import { RankedProofHttpError } from './rankedProofHttpError.js'

type Action = 'issue' | 'submit'
type Scope = 'public' | 'owned'
const SETUP_FIELD_COUNT = 3
const MAX_RANKED_SETUP_BYTES = 512

/** Explicit rollout gate: ordinary cloud availability does not authorize ranked
 * competition. Do not set the ranked switch until the parity/load gates pass. */
export function rankedSubmissionEnabled(): boolean {
  return process.env.TRACKFORGE_ENABLED === 'true' && process.env.TRACKFORGE_RANKED_ENABLED === 'true'
}

/** Bound bytes before parsing. The Functions host must also enforce its own
 * request size limit; this protects application work, not host buffering. */
async function readRankedBody(request: HttpRequest, maximum: number): Promise<string> {
  const length = request.headers.get('content-length')
  if (length !== null && (!/^\d+$/.test(length) || !Number.isSafeInteger(Number(length)) || Number(length) > maximum)) {
    throw new HttpError(HTTP_STATUS.contentTooLarge, 'Ranked request too large.')
  }
  const reader = request.body?.getReader()
  if (!reader) throw new HttpError(HTTP_STATUS.badRequest, 'Ranked request body required.')
  let bytes = 0
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const chunks: string[] = []
  try {
    while (true) {
      const next = await reader.read()
      if (next.done) break
      bytes += next.value.byteLength
      if (bytes > maximum) throw new HttpError(HTTP_STATUS.contentTooLarge, 'Ranked request too large.')
      try { chunks.push(decoder.decode(next.value, { stream: true })) }
      catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid UTF-8 ranked request.') }
    }
    try { chunks.push(decoder.decode()) }
    catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid UTF-8 ranked request.') }
    return chunks.join('')
  } finally {
    await reader.cancel()
    reader.releaseLock()
  }
}

function issueRequest(raw: string) {
  let value: unknown
  try { value = JSON.parse(raw) } catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid ranked setup JSON.') }
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid ranked setup.')
  const input = value as Record<string, unknown>
  if (Object.keys(input).length !== SETUP_FIELD_COUNT || !isDigest(input.trackId) || !isDigest(input.revision) || !isCarId(input.car)) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid ranked setup.')
  }
  return { trackId: input.trackId, revision: input.revision, car: input.car }
}

function rankedError(error: RankedProofHttpError, origin?: string) {
  const body = { error: error.message, reason: error.reason }
  return error.status === HTTP_STATUS.tooManyRequests && error.reason === 'verification-busy'
    ? retryResponse(body, origin) : response(error.status, body, origin)
}

export function rankedSubmissionHandler(action: Action, scope: Scope = 'public') {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true' || (scope === 'public' && !rankedSubmissionEnabled())) {
        throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Race verification is not available.')
      }
      if (request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
      const processRequest = async () => {
        const config = getConfig()
        const timing = new RankedProofTiming()
        const authenticate = scope === 'public' ? registeredGameUser : gameUser
        const owner = await timing.measure('auth', () => authenticate(request, config.googleClientId))
        const factory = scope === 'owned' ? ownedTrackRace : publicRankedRace
        if (action === 'issue') {
          const input = issueRequest(await readRankedBody(request, MAX_RANKED_SETUP_BYTES))
          return response(HTTP_STATUS.created, await factory(config).issue(owner, input.trackId, input.revision, input.car), origin)
        }
        const sessionId = request.params.sessionId ?? ''
        if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(sessionId)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid race session.')
        const raw = await readRankedBody(request, MAX_REPLAY_BYTES)
        const receipt = await factory(config).submit(owner, sessionId, raw, timing)
        const reply = response(HTTP_STATUS.ok, receipt, origin)
        return { ...reply, headers: { ...reply.headers, ...timing.headers(origin) } }
      }
      // Proof routes already have their own registered request budget.
      return await (action === 'issue' ? rankedIssueAdmission.run(processRequest) : processRequest())
    } catch (error) {
      logHttpHandlerFailure(context, 'Ranked submission unavailable', error)
      if (error instanceof RankedProofHttpError) return rankedError(error, origin)
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Ranked racing temporarily unavailable.' }, origin)
    }
  }
}

registerHttp('trackForgeRankedIssue', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/ranked/sessions', handler: rankedSubmissionHandler('issue') })
registerHttp('trackForgeRankedSubmit', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/ranked/sessions/{sessionId}/proof', handler: rankedSubmissionHandler('submit') })

registerHttp('trackForgeOwnedGhostIssue', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/ghost-verification/sessions', handler: rankedSubmissionHandler('issue', 'owned') })
registerHttp('trackForgeOwnedGhostSubmit', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/ghost-verification/sessions/{sessionId}/proof', handler: rankedSubmissionHandler('submit', 'owned') })

