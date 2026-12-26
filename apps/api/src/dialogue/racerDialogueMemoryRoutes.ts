import type { HttpRequest, InvocationContext } from '@azure/functions'
import { RateLimiterMemory, RateLimiterRes } from 'rate-limiter-flexible'
import { isRacerPersonalityId } from '../../../../src/domain/contentStudio/racerPersonality.js'
import { storyById } from '../../../../src/domain/dialogue/catalog.js'
import { decodeMemories } from '../../../../src/domain/dialogue/memory.js'
import { registeredGameUser } from '../auth/auth.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { mergeRacerDialogueMemories, readRacerDialogueMemories } from './racerDialogueMemoryStore.js'

const MAX_FUTURE_SKEW_MS = 300_000
const accountRate = new RateLimiterMemory({ points: 120, duration: 60 })

async function requireCapacity(userId: string): Promise<void> {
  try {
    await accountRate.consume(userId)
  } catch (error) {
    if (error instanceof RateLimiterRes) throw new HttpError(HTTP_STATUS.tooManyRequests, 'Dialogue sync is busy. Retry later.')
    throw error
  }
}

function decodeUpdate(body: Record<string, unknown>, now: number) {
  try {
    if (Object.keys(body).some(key => key !== 'entries')) throw new Error('Unexpected dialogue history fields.')
    const entries = decodeMemories(body.entries)
    const latest = now + MAX_FUTURE_SKEW_MS
    if (entries.some(entry => entry.at > latest || !storyById.has(entry.story))) throw new Error('Invalid dialogue history entry.')
    return entries
  } catch {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid dialogue history.')
  }
}

export async function racerDialogueMemoryHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (request.method !== 'GET' && request.method !== 'POST') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const racerId = request.params.id
    if (!isRacerPersonalityId(racerId)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer identifier.')
    const config = getConfig()
    const userId = await registeredGameUser(request, config.googleClientId)
    await requireCapacity(userId)
    const owner = { config, userId, racerId }
    const entries = request.method === 'POST'
      ? await mergeRacerDialogueMemories(owner, decodeUpdate(await readBody(request), Date.now()))
      : await readRacerDialogueMemories(owner)
    return response(HTTP_STATUS.ok, { entries }, origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Dialogue history unavailable.', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Dialogue history unavailable.' }, origin)
  }
}

registerHttp('trackForgeRacerDialogueMemory', {
  methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/racer-dialogue-memory/{id}', handler: racerDialogueMemoryHandler,
})
