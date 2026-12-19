import { STUDIO_KINDS } from '../../../../src/domain/contentStudio/catalog.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError, readBody, response } from '../http/http.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { deleteStudio, listStudio, publishStudio, readStudio, saveStudio } from './contentStudioStore.js'

async function list(query: URLSearchParams) {
  const cursors = query.getAll('cursor')
  if (cursors.length > 1 || (cursors.length === 1 && (!cursors[0] || cursors[0].length > 8192)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Content Studio cursor.')
  const searches = query.getAll('search')
  if (searches.length > 1 || (searches[0]?.length ?? 0) > 80) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Content Studio search.')
  const kinds = query.getAll('kind')
  const kind = STUDIO_KINDS.find(value => value === kinds[0])
  if (kinds.length > 1 || (kinds.length === 1 && !kind)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Content Studio kind.')
  const search = searches[0]?.trim().toLowerCase()
  if (kind) return listStudio(cursors[0], search || undefined, kind)
  return search ? listStudio(cursors[0], search) : listStudio(cursors[0])
}

export const adminContentStudioHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'], errorMessage: 'Content Studio unavailable.',
  async handle(request, _context, origin) {
    if (request.method === 'GET') return response(HTTP_STATUS.ok, await list(request.query), origin)
    const body = await readBody(request, 1_250_000)
    const keys = body.action === 'save' ? ['action', 'content', ...(Object.hasOwn(body, 'thumbnail') ? ['thumbnail'] : [])] :
      body.action === 'read' || body.action === 'publish' || body.action === 'delete' ? ['action', 'id', 'revision'] : []
    if (!keys.length || Object.keys(body).length !== keys.length || keys.some(key => !Object.hasOwn(body, key)))
      throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Content Studio action or fields.')
    if (body.action === 'delete') {
      await deleteStudio(body.id, body.revision)
      return response(HTTP_STATUS.ok, { deleted: true }, origin)
    }
    const record = body.action === 'read' ? await readStudio(body.id, body.revision) :
      body.action === 'save' ? await saveStudio(body.content, body.thumbnail) :
      body.action === 'publish' ? await publishStudio(body.id, body.revision) : undefined
    if (!record) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Content Studio action.')
    return response(HTTP_STATUS.ok, { record }, origin)
  },
})
registerHttp('trackForgeAdminContentStudio', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/content-studio', handler: adminContentStudioHandler })
