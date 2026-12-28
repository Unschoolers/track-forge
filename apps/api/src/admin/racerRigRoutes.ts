import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { createAdminRouteHandler } from './adminRoute.js'
import { MAX_RIG_BODY_CHARS, rigIdentity, type RigIdentity } from './racerRigArchive.js'
import { publishRacerRig, publishRacerRigArchive, readRacerRig, readRacerRigStatuses, saveRacerRig } from './racerRigStore.js'
import { changeRigLifecycle, studioRigUsage } from './studioArtworkLifecycle.js'

const sourceFields = ['action', 'key', 'sourceSha256']
const archiveFields = [...sourceFields, 'archive', 'expectedRevision']
function verifyFields(body: Record<string, unknown>, keys: readonly string[]) {
  if (Object.keys(body).length !== keys.length || keys.some(key => !Object.hasOwn(body, key))) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer rig action or fields.')
  }
}

function publish(source: RigIdentity, body: Record<string, unknown>) {
  if (Object.hasOwn(body, 'revision')) {
    verifyFields(body, [...sourceFields, 'revision'])
    return publishRacerRig(source, body.revision)
  }
  verifyFields(body, archiveFields)
  return publishRacerRigArchive(source, body.archive, body.expectedRevision)
}

export const adminRacerRigHandler = createAdminRouteHandler({
  methods: ['POST'], errorMessage: 'Racer rigs unavailable.',
  async handle(request, _context, origin) {
    const body = await readBody(request, MAX_RIG_BODY_CHARS)
    if (body.action === 'status') {
      verifyFields(body, ['action', 'keys'])
      return response(HTTP_STATUS.ok, { records: await readRacerRigStatuses(body.keys) }, origin)
    }
    const source = rigIdentity(body.key, body.sourceSha256)
    switch (body.action) {
      case 'read':
        verifyFields(body, sourceFields)
        return response(HTTP_STATUS.ok, { record: await readRacerRig(source) ?? null }, origin)
      case 'save':
        verifyFields(body, archiveFields)
        return response(HTTP_STATUS.ok, { record: await saveRacerRig(source, body.archive, body.expectedRevision) }, origin)
      case 'publish':
        return response(HTTP_STATUS.ok, { record: await publish(source, body) }, origin)
      case 'usage':
        verifyFields(body, sourceFields)
        return response(HTTP_STATUS.ok, { usage: await studioRigUsage(source) }, origin)
      case 'archive':
      case 'restore':
      case 'trash':
        verifyFields(body, [...sourceFields, 'expectedRevision'])
        return response(HTTP_STATUS.ok, { record: await changeRigLifecycle(source, body.expectedRevision, body.action) }, origin)
      default:
        throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer rig action.')
    }
  },
})
registerHttp('trackForgeAdminRacerRigs', { methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/racer-rigs', handler: adminRacerRigHandler })
