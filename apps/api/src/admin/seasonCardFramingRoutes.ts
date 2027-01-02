import { recordAdminAction } from './adminActionHistory.js'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { decodeCardFraming, isSeasonCardRevision, legacySeasonCardFraming, type CardFraming } from '../../../../src/domain/progression/seasonCardFraming.js'
import { decodeCardBackground, type CardBackground } from '../../../../src/domain/contentStudio/cardBackground.js'
import { winterCard } from '../../../../src/domain/progression/winterCards.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { publishSeasonBackground, publishSeasonCardFraming, readSeasonCardFraming } from './seasonCardFramingStore.js'

type PublishRequest =
  | { kind: 'default'; background: CardBackground; expectedRevision: number }
  | { kind: 'card'; outfitId: string; framing: CardFraming; expectedRevision: number; background?: CardBackground | null }

function invalidRequest(): never {
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid season card framing.')
}

function publishRequest(body: Record<string, unknown>, scenes: boolean): PublishRequest {
  if (!isSeasonCardRevision(body.expectedRevision)) return invalidRequest()
  if (scenes && Object.keys(body).every(key => ['background', 'expectedRevision'].includes(key))) {
    const background = decodeCardBackground(body.background)
    if (background === undefined) return invalidRequest()
    return { kind: 'default', background, expectedRevision: body.expectedRevision }
  }
  const framing = decodeCardFraming(body.framing)
  const keys = scenes ? ['outfitId', 'framing', 'expectedRevision', 'background'] : ['outfitId', 'framing', 'expectedRevision']
  if (Object.keys(body).some(key => !keys.includes(key)) || typeof body.outfitId !== 'string' || !winterCard(body.outfitId) || !framing) return invalidRequest()
  const background = body.background === null ? null : decodeCardBackground(body.background)
  if (body.background !== undefined && background === undefined) return invalidRequest()
  return { kind: 'card', outfitId: body.outfitId, framing, expectedRevision: body.expectedRevision,
    ...(background === undefined ? {} : { background }) }
}

export const adminSeasonCardFramingHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'], errorMessage: 'Season card framing unavailable.',
  async handle(request, context, origin) {
    const scenes = request.query?.get('scenes') === '1'
    const result = request.method === 'GET' ? await readSeasonCardFraming() : await publish(request, scenes)
    if (request.method === 'POST') await recordAdminAction(context, 'season-card-changed', [result.revision])
    return response(HTTP_STATUS.ok, scenes ? result : legacySeasonCardFraming(result), origin)
  },
})

async function publish(request: HttpRequest, scenes: boolean) {
  const body = publishRequest(await readBody(request), scenes)
  if (body.kind === 'default') return publishSeasonBackground(body.background, body.expectedRevision)
  return publishSeasonCardFraming(body.outfitId, body.framing, body.expectedRevision, body.background)
}

export async function seasonCardFramingHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const framing = await readSeasonCardFraming()
    const result = response(HTTP_STATUS.ok, request.query?.get('scenes') === '1' ? framing : legacySeasonCardFraming(framing), origin)
    return { ...result, headers: { ...result.headers, 'Cache-Control': 'public, max-age=30', Vary: 'Origin' } }
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    logBackendException(context, 'Season card framing unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Season card framing unavailable.' }, origin)
  }
}

registerHttp('trackForgeAdminSeasonCardFraming', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/admin/season-card-framing', handler: adminSeasonCardFramingHandler })
registerHttp('trackForgeSeasonCardFraming', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous',
  route: 'trackforge/season-card-framing', handler: seasonCardFramingHandler })
