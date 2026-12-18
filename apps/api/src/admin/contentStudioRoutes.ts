import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError, readBody, response } from '../http/http.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { listStudio, publishStudio, readStudio, saveStudio } from './contentStudioStore.js'

export const adminContentStudioHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'], errorMessage: 'Content Studio unavailable.',
  async handle(request, _context, origin) {
    if (request.method === 'GET') {
      const cursors = request.query.getAll('cursor')
      if (cursors.length > 1 || (cursors.length === 1 && (!cursors[0] || cursors[0].length > 8192)))
        throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Content Studio cursor.')
      return response(HTTP_STATUS.ok, await listStudio(cursors[0]), origin)
    }
    const body = await readBody(request, 1_100_000)
    const keys = body.action === 'save' ? ['action', 'content'] :
      body.action === 'read' || body.action === 'publish' ? ['action', 'id', 'revision'] : []
    if (!keys.length || Object.keys(body).length !== keys.length || keys.some(key => !Object.hasOwn(body, key)))
      throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Content Studio action or fields.')
    const record = body.action === 'read' ? await readStudio(body.id, body.revision) :
      body.action === 'save' ? await saveStudio(body.content) :
      body.action === 'publish' ? await publishStudio(body.id, body.revision) : undefined
    if (!record) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Content Studio action.')
    return response(HTTP_STATUS.ok, { record }, origin)
  },
})
registerHttp('trackForgeAdminContentStudio', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/content-studio', handler: adminContentStudioHandler })
