import type { HttpRequest, InvocationContext } from '@azure/functions'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { deleteRacer, listRacers, publishRacer, readRacer, releasedArtwork, saveRacer } from './racerStore.js'

export const adminRacersHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'], errorMessage: 'Racer catalog unavailable.',
  async handle(request, _context, origin) {
    if (request.method === 'GET') {
      const cursors = request.query.getAll('cursor')
      if (cursors.length > 1 || (cursors.length === 1 && (!cursors[0] || cursors[0].length > 8192))) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer cursor.')
      return response(HTTP_STATUS.ok, await listRacers(cursors[0]), origin)
    }
    const body = await readBody(request)
    const keys = body.action === 'save' ? ['action', 'definition'] : body.action === 'read' || body.action === 'publish' || body.action === 'delete' ? ['action', 'id', 'revision'] : []
    if (!keys.length || Object.keys(body).length !== keys.length || keys.some(key => !Object.hasOwn(body, key))) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer action.')
    if (body.action === 'delete') {
      await deleteRacer(body.id, body.revision)
      return response(HTTP_STATUS.ok, { deleted: true }, origin)
    }
    const record = body.action === 'save' ? await saveRacer(body.definition) : body.action === 'read' ? await readRacer(body.id, body.revision) : await publishRacer(body.id, body.revision)
    return response(HTTP_STATUS.ok, { record }, origin)
  },
})
export async function racerArtworkHandler(request: HttpRequest, context: InvocationContext) {
  try {
    const data = await releasedArtwork(request.params.id ?? '', request.params.revision ?? '', request.params.slot ?? '')
    const match = /^data:image\/(png|webp);base64,(.+)$/.exec(data)
    if (!match?.[2]) throw new Error('Invalid artwork encoding.')
    return { status: HTTP_STATUS.ok, headers: { 'Content-Type': `image/${match[1]}`, 'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*' }, body: Buffer.from(match[2], 'base64') }
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message })
    context.error('Racer artwork unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Racer artwork unavailable.' })
  }
}
registerHttp('trackForgeAdminRacers', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/racers', handler: adminRacersHandler })
registerHttp('trackForgeRacerArtwork', { methods: ['GET'], authLevel: 'anonymous', route: 'trackforge/racer-art/{id}/{revision}/{slot}', handler: racerArtworkHandler })
