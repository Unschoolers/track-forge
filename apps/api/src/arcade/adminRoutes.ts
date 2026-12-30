import type { HttpRequest } from '@azure/functions'
import { isArcadeKind } from '../../../../src/domain/playground/arcade.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { getConfig } from '../infrastructure/config.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError, readBody, response } from '../http/http.js'
import { createAdminRouteHandler } from '../admin/adminRoute.js'
import { changeArcadePublication, readArcadeDraft, readArcadeStudio } from './store.js'

const PUBLICATION_BYTES = 4096

function verify(body: Record<string, unknown>, names: readonly string[]) {
  if (Object.keys(body).length !== names.length || names.some(name => !Object.hasOwn(body, name)))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Arcade Studio action or fields.')
}
async function post(request: HttpRequest) {
  const body = await readBody(request, PUBLICATION_BYTES)
  if ((body.action !== 'publish' && body.action !== 'unpublish') || !isArcadeKind(body.kind) ||
      (body.expectedRevision !== null && (typeof body.expectedRevision !== 'string' || !/^[a-f0-9]{64}$/.test(body.expectedRevision))))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Arcade Studio publication.')
  if (body.action === 'publish') verify(body, ['action', 'kind', 'expectedRevision', 'draft'])
  else verify(body, ['action', 'kind', 'expectedRevision'])
  return changeArcadePublication(getConfig(), body.action, body.kind, body.expectedRevision,
    body.action === 'publish' ? body.draft : undefined)
}

export const adminArcadeHandler = createAdminRouteHandler({
  methods: ['GET', 'POST'], errorMessage: 'Arcade Studio unavailable.',
  async handle(request, _context, origin) {
    const config = getConfig()
    if (request.method === 'GET') {
      const drafts = request.query.getAll('draft')
      if (drafts.length > 1 || (drafts[0] !== undefined && !/^[a-f0-9]{64}$/.test(drafts[0])))
        throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Arcade draft revision.')
      return response(HTTP_STATUS.ok, drafts[0] ? await readArcadeDraft(config, drafts[0]) : await readArcadeStudio(config), origin)
    }
    return response(HTTP_STATUS.ok, await post(request), origin)
  },
})
registerHttp('trackForgeAdminArcade', { methods: ['GET', 'POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/arcade', handler: adminArcadeHandler })
