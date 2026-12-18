import { createAdminRouteHandler } from '../adminRoute.js'
import { HttpError, readBody, response } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { monitoringOwner, readReference, type createIncidentSnapshots } from './incidentSnapshots.js'
import { trackingEvidence, trackingUpdate } from './incidentTracking.js'
import type { IncidentTrackingStore } from './incidentTrackingStore.js'

const MAX_BODY = 4096
export function createIncidentTrackingHandler(snapshots: ReturnType<typeof createIncidentSnapshots>, store: IncidentTrackingStore) {
  return createAdminRouteHandler({
    methods: ['POST'], errorMessage: 'Incident tracking unavailable.',
    handle: async (request, _context, origin) => {
      const body = await readBody(request, MAX_BODY)
      const { group } = snapshots.detail(monitoringOwner(request.headers.get('authorization')), readReference(body.reference))
      if (body.action === 'read' && Object.keys(body).length === 2) {
        return response(HTTP_STATUS.ok, { schemaVersion: 1, tracking: trackingEvidence(group, await store.read(group)) }, origin)
      }
      if (body.action === 'check' && Object.keys(body).length === 2) {
        const previous = await store.read(group)
        const update = previous ? trackingUpdate({ ...previous }, Date.now()) : { state: 'investigating' as const, note: '' }
        const saved = await store.save(group, { ...update, checkedThrough: new Date(group.lastSeen).toISOString() }, previous?.revision)
        return response(HTTP_STATUS.ok, { schemaVersion: 1, tracking: trackingEvidence(group, saved) }, origin)
      }
      if (body.action !== 'save' || Object.keys(body).some(key => !['action', 'reference', 'revision', 'state', 'pr', 'deployedAt', 'note'].includes(key))) {
        throw new HttpError(HTTP_STATUS.badRequest, 'Invalid incident tracking request.')
      }
      const revision = body.revision
      if (revision !== undefined && (typeof revision !== 'string' || !/^[0-9a-f-]{36}$/.test(revision))) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid incident tracking revision.')
      const update = trackingUpdate(body, Date.now())
      const saved = await store.save(group, update, revision)
      return response(HTTP_STATUS.ok, { schemaVersion: 1, tracking: trackingEvidence(group, saved) }, origin)
    },
  })
}
