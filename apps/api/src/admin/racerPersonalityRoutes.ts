import type { HttpRequest, InvocationContext } from '@azure/functions'
import { decodeRacerPersonalityRecord, isRacerPersonalityId } from '../../../../src/domain/contentStudio/racerPersonality.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { recordAdminAction } from './adminActionHistory.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { publishRacerPersonality, readRacerPersonality } from './racerPersonalityStore.js'

const unavailable = 'Racer personality unavailable.'

function racerId(request: HttpRequest): string {
  const id = request.params.id
  if (!isRacerPersonalityId(id)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer identifier.')
  return id
}

function decodeUpdate(id: string, body: Record<string, unknown>) {
  if (Object.keys(body).some(key => key !== 'expectedRevision' && key !== 'personality')) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer personality update.')
  }
  try {
    return decodeRacerPersonalityRecord({ id, revision: body.expectedRevision, personality: body.personality })
  } catch {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer personality update.')
  }
}

export const adminRacerPersonalityHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'], errorMessage: unavailable,
  async handle(request, context, origin) {
    const id = racerId(request)
    const record = request.method === 'GET' ? await readRacerPersonality(id) :
      await publishRacerPersonality(decodeUpdate(id, await readBody(request)))
    if (request.method === 'POST') await recordAdminAction(context, 'racer-personality-changed', [id, record.revision])
    return response(HTTP_STATUS.ok, record, origin)
  },
})

export async function racerPersonalityHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const result = response(HTTP_STATUS.ok, await readRacerPersonality(racerId(request)), origin)
    return { ...result, headers: { ...result.headers, 'Cache-Control': 'public, max-age=30', Vary: 'Origin' } }
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, unavailable, error)
    return response(HTTP_STATUS.serviceUnavailable, { error: unavailable }, origin)
  }
}

registerHttp('trackForgeAdminRacerPersonality', {
  methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/racer-personality/{id}', handler: adminRacerPersonalityHandler,
})
registerHttp('trackForgeRacerPersonality', {
  methods: ['GET', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/racer-personality/{id}', handler: racerPersonalityHandler,
})
