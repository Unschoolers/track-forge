import type { HttpRequest, InvocationContext } from '@azure/functions'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HttpError, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { requirePublishedSkin } from './publishedSkin.js'

/** Only immutable published upload content is public. Never expose admin records or drafts. */
export async function vehicleArtworkHandler(request: HttpRequest, context: InvocationContext) {
  try {
    const { content } = await requirePublishedSkin(request.query.get('skin'))
    return { status: HTTP_STATUS.ok, jsonBody: content, headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Access-Control-Allow-Origin': '*',
    } }
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: 'Vehicle artwork unavailable.' }, '*')
    context.error('Vehicle artwork unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Vehicle artwork unavailable.' }, '*')
  }
}
registerHttp('trackForgeVehicleArtwork', { methods: ['GET'], authLevel: 'anonymous', route: 'trackforge/vehicle-art', handler: vehicleArtworkHandler })
