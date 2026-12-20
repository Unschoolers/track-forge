import type { HttpRequest, InvocationContext } from '@azure/functions'
import { decodeCardFraming, isSeasonCardRevision, type CardFraming } from '../../../../src/domain/progression/seasonCardFraming.js'
import { winterCard } from '../../../../src/domain/progression/winterCards.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { publishSeasonCardFraming, readSeasonCardFraming } from './seasonCardFramingStore.js'

function publishRequest(body: Record<string, unknown>): { outfitId: string; framing: CardFraming; expectedRevision: number } {
  const framing = decodeCardFraming(body.framing)
  if (Object.keys(body).some(key => !['outfitId', 'framing', 'expectedRevision'].includes(key)) || typeof body.outfitId !== 'string' || !winterCard(body.outfitId) ||
    !framing || !isSeasonCardRevision(body.expectedRevision))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid season card framing.')
  return { outfitId: body.outfitId, framing, expectedRevision: body.expectedRevision }
}

export const adminSeasonCardFramingHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'], errorMessage: 'Season card framing unavailable.',
  async handle(request, _context, origin) {
    if (request.method === 'GET') return response(HTTP_STATUS.ok, await readSeasonCardFraming(), origin)
    const { outfitId, framing, expectedRevision } = publishRequest(await readBody(request))
    return response(HTTP_STATUS.ok, await publishSeasonCardFraming(outfitId, framing, expectedRevision), origin)
  },
})

export async function seasonCardFramingHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    origin = allowedOrigin(request)
    if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
    if (request.method !== 'GET') throw new HttpError(HTTP_STATUS.methodNotAllowed, 'Method not allowed.')
    if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
    const result = response(HTTP_STATUS.ok, await readSeasonCardFraming(), origin)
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
