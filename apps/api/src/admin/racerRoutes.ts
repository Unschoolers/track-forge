import type { HttpRequest, InvocationContext } from '@azure/functions'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { recordAdminAction } from './adminActionHistory.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { readPublishedBackground } from './cardBackgrounds.js'
import { deleteRacer, listRacers, publishRacer, readRacer, releasedArtwork, releasedScenes, saveRacer } from './racerStore.js'

const MAX_CURSOR_CHARS = 8_192

function racerActionFields(action: unknown): readonly string[] {
  if (action === 'save') return ['action', 'definition']
  if (action === 'read' || action === 'publish' || action === 'delete') return ['action', 'id', 'revision']
  return []
}

async function racerCommand(body: Record<string, unknown>, context: InvocationContext) {
  const keys = racerActionFields(body.action)
  if (!keys.length || Object.keys(body).length !== keys.length || keys.some(key => !Object.hasOwn(body, key)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer action.')
  if (body.action === 'delete') {
    await deleteRacer(body.id, body.revision)
    return { deleted: true }
  }
  const record = body.action === 'save' ? await saveRacer(body.definition) : body.action === 'read' ? await readRacer(body.id, body.revision) : await publishRacer(body.id, body.revision)
  if (body.action === 'publish') await recordAdminAction(context, 'racer-published', [record.definition.id, record.revision], record.updatedAt)
  return { record }
}

export const adminRacersHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'], errorMessage: 'Racer catalog unavailable.',
  async handle(request, context, origin) {
    if (request.method === 'POST') return response(HTTP_STATUS.ok, await racerCommand(await readBody(request), context), origin)
    const cursors = request.query.getAll('cursor')
    if (cursors.length > 1 || (cursors.length === 1 && (!cursors[0] || cursors[0].length > MAX_CURSOR_CHARS)))
      throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer cursor.')
    return response(HTTP_STATUS.ok, await listRacers(cursors[0]), origin)
  },
})
const publicArtHeaders = { 'Cache-Control': 'public, max-age=31536000, immutable', 'Access-Control-Allow-Origin': '*' }

function imageResponse(data: string) {
  const match = /^data:image\/(png|webp);base64,(.+)$/.exec(data)
  if (!match?.[2]) throw new Error('Invalid artwork encoding.')
  return { status: HTTP_STATUS.ok, headers: { ...publicArtHeaders, 'Content-Type': `image/${match[1]}` }, body: Buffer.from(match[2], 'base64') }
}

export async function racerArtworkHandler(request: HttpRequest, context: InvocationContext) {
  try {
    const id = request.params.id ?? '', revision = request.params.revision ?? ''
    if (request.params.slot === 'scenes') {
      const scenes = await releasedScenes(id, revision)
      return { ...response(HTTP_STATUS.ok, scenes), headers: { ...publicArtHeaders, 'Content-Type': 'application/json; charset=utf-8' } }
    }
    const data = await releasedArtwork(id, revision, request.params.slot ?? '')
    return imageResponse(data)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message })
    context.error('Racer artwork unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Racer artwork unavailable.' })
  }
}
registerHttp('trackForgeAdminRacers', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/racers', handler: adminRacersHandler })
registerHttp('trackForgeRacerArtwork', { methods: ['GET'], authLevel: 'anonymous', route: 'trackforge/racer-art/{id}/{revision}/{slot}', handler: racerArtworkHandler })

export async function cardBackgroundHandler(request: HttpRequest, context: InvocationContext) {
  try {
    const data = await readPublishedBackground(request.params.id ?? '', request.params.revision ?? '')
    return imageResponse(data)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message })
    context.error('Card background unavailable', error)
    return response(HTTP_STATUS.serviceUnavailable, { error: 'Card background unavailable.' })
  }
}
registerHttp('trackForgeCardBackground', { methods: ['GET'], authLevel: 'anonymous', route: 'trackforge/card-background/{id}/{revision}', handler: cardBackgroundHandler })
