import { recordAdminAction } from './adminActionHistory.js'
import { studioCursor } from './contentStudioCursor.js'
import { STUDIO_KINDS } from '../../../../src/domain/contentStudio/catalog.js'
import type { StudioLifecycleFilter } from '../../../../src/domain/contentStudio/catalogLifecycle.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError, readBody, response } from '../http/http.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { deleteStudio, listStudio, publishStudio, readStudio, saveStudio } from './contentStudioStore.js'
import { changeArtworkLifecycle, studioArtworkUsage } from './studioArtworkLifecycle.js'

function lifecycleFilter(query: URLSearchParams): StudioLifecycleFilter | undefined {
  const values = query.getAll('lifecycle')
  const filter = values[0]
  if (!values.length) return undefined
  if (values.length === 1 && (filter === 'active' || filter === 'archived' || filter === 'trashed' || filter === 'all')) return filter
  throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Content Studio lifecycle.')
}

function kindFilter(query: URLSearchParams) {
  const kinds = query.getAll('kind')
  const kind = STUDIO_KINDS.find(value => value === kinds[0])
  if (kinds.length > 1 || (kinds.length === 1 && !kind)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Content Studio kind.')
  return kind
}

async function list(query: URLSearchParams) {
  const cursor = studioCursor(query)
  const searches = query.getAll('search')
  if (searches.length > 1 || (searches[0]?.length ?? 0) > 80) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Content Studio search.')
  const kind = kindFilter(query)
  const search = searches[0]?.trim().toLowerCase()
  const lifecycle = lifecycleFilter(query)
  if (lifecycle) return listStudio(cursor, search || undefined, kind, lifecycle)
  if (kind) return listStudio(cursor, search || undefined, kind)
  return search ? listStudio(cursor, search) : listStudio(cursor)
}

function verifyFields(body: Record<string, unknown>, keys: readonly string[]) {
  if (Object.keys(body).length !== keys.length || keys.some(key => !Object.hasOwn(body, key)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Content Studio action or fields.')
}
async function post(body: Record<string, unknown>) {
  if (body.action === 'save') {
    verifyFields(body, ['action', 'content', ...(Object.hasOwn(body, 'thumbnail') ? ['thumbnail'] : [])])
    return { record: await saveStudio(body.content, body.thumbnail) }
  }
  verifyFields(body, ['action', 'id', 'revision'])
  switch (body.action) {
    case 'read': return { record: await readStudio(body.id, body.revision) }
    case 'publish': return { record: await publishStudio(body.id, body.revision) }
    case 'usage': return { usage: await studioArtworkUsage(body.id, body.revision) }
    case 'archive':
    case 'restore':
    case 'trash': return { record: await changeArtworkLifecycle(body.id, body.revision, body.action) }
    case 'delete':
      await deleteStudio(body.id, body.revision)
      return { deleted: true }
    default: throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Content Studio action.')
  }
}

export const adminContentStudioHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'], errorMessage: 'Content Studio unavailable.',
  async handle(request, context, origin) {
    if (request.method === 'GET') return response(HTTP_STATUS.ok, await list(request.query), origin)
    const body = await readBody(request, 1_250_000)
    const result = await post(body)
    if (body.action === 'publish' && result.record)
      await recordAdminAction(context, 'content-published', [result.record.content.id, result.record.revision], result.record.publishedAt)
    return response(HTTP_STATUS.ok, result, origin)
  },
})
registerHttp('trackForgeAdminContentStudio', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/content-studio', handler: adminContentStudioHandler })
