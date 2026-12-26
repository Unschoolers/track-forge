import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { MAX_RIG_BODY_CHARS, rigIdentity } from './racerRigArchive.js'
import { publishRacerRig, readRacerRig, saveRacerRig } from './racerRigStore.js'

const sourceFields = ['action', 'key', 'sourceSha256']
function verifyFields(body: Record<string, unknown>, keys: readonly string[]) {
  if (Object.keys(body).length !== keys.length || keys.some(key => !Object.hasOwn(body, key))) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer rig action or fields.')
  }
}

export const adminRacerRigHandler = createAdminRouteHandler({
  methods: ['POST'], errorMessage: 'Racer rigs unavailable.',
  async handle(request, _context, origin) {
    const body = await readBody(request, MAX_RIG_BODY_CHARS)
    const source = rigIdentity(body.key, body.sourceSha256)
    switch (body.action) {
      case 'read':
        verifyFields(body, sourceFields)
        return response(HTTP_STATUS.ok, { record: await readRacerRig(source) ?? null }, origin)
      case 'save':
        verifyFields(body, [...sourceFields, 'archive', 'expectedRevision'])
        return response(HTTP_STATUS.ok, { record: await saveRacerRig(source, body.archive, body.expectedRevision) }, origin)
      case 'publish':
        verifyFields(body, [...sourceFields, 'revision'])
        return response(HTTP_STATUS.ok, { record: await publishRacerRig(source, body.revision) }, origin)
      default:
        throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer rig action.')
    }
  },
})
registerHttp('trackForgeAdminRacerRigs', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/racer-rigs', handler: adminRacerRigHandler })
