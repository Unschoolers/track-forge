import { createIncidentTrackingHandler } from './incidentTrackingHandler.js'
import { cosmosIncidentTracking, type IncidentTrackingStore } from './incidentTrackingStore.js'
import { registerHttp } from '../../infrastructure/monitoredFunctions.js'
import { createAdminRouteHandler } from '../adminRoute.js'
import { HttpError, readBody, response } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { configuredAzureView, createAzureIncidentReader, type IncidentReader } from './azureIncidentReader.js'
import { incidentScope } from './incidentQuery.js'
import { createIncidentSnapshots, monitoringOwner, parseFilters, readReference } from './incidentSnapshots.js'

const MAX_FILTER_CHARS = 512
const METRICS_CACHE_MS = 60_000
const MAX_METRICS_CONTEXTS = 12
const unavailable = { status: 'unavailable', reason: 'monitoring-not-configured' } as const

export function createIncidentHandlers(reader: IncidentReader, trackingStore?: IncidentTrackingStore) {
  const snapshots = createIncidentSnapshots(Date.now, trackingStore)
  const metricsCache = new Map<string, { checkedAt: number; result: unknown }>()
  const list = createAdminRouteHandler({
    methods: ['POST'],
    errorMessage: 'Incident observations unavailable.',
    handle: async (request, context, origin) => {
      const body = await readBody(request, MAX_FILTER_CHARS)
      const filters = parseFilters(body)
      const owner = monitoringOwner(request.headers.get('authorization'))
      const cached = body.cursor === undefined ? await snapshots.cached(owner, filters) : await snapshots.next(owner, filters, body.cursor)
      if (cached) {
        if (cached.evidence.reviewStatus === 'unavailable') context.warn('Admin incident review state unavailable', cached.evidence.reviewError)
        return response(HTTP_STATUS.ok, { schemaVersion: 1, ...filters, ...cached.scope, status: 'available', evidence: cached.evidence }, origin)
      }
      const scope = incidentScope(filters.window, Date.now())
      const result = await reader.read(scope, context)
      if (result.status === 'unavailable') {
        context.warn('Admin incident observations unavailable', result.reason)
        return response(HTTP_STATUS.ok, { schemaVersion: 1, ...filters, ...scope, ...result }, origin)
      }
      const evidence = await snapshots.save(owner, filters, scope, result.evidence.groups, result.evidence.truncated)
      if (evidence.reviewStatus === 'unavailable') context.warn('Admin incident review state unavailable', evidence.reviewError)
      return response(HTTP_STATUS.ok, { schemaVersion: 1, ...filters, ...scope, status: 'available', evidence }, origin)
    },
  })
  const detail = createAdminRouteHandler({
    methods: ['POST'],
    errorMessage: 'Incident detail unavailable.',
    handle: async (request, context, origin) => {
      const body = await readBody(request, MAX_FILTER_CHARS)
      if (Object.keys(body).length !== 1) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid incident detail request.')
      const reference = readReference(body.reference)
      const { scope, group } = snapshots.detail(monitoringOwner(request.headers.get('authorization')), reference)
      const result = await reader.detail?.(scope, group, context) ?? unavailable
      if (result.status === 'unavailable') context.warn('Admin incident detail unavailable', result.reason)
      return response(HTTP_STATUS.ok, { schemaVersion: 1, reference, ...scope, ...result, azureView: configuredAzureView() }, origin)
    },
  })
  const metrics = createAdminRouteHandler({
    methods: ['POST'],
    errorMessage: 'Service observations unavailable.',
    handle: async (request, context, origin) => {
      const body = await readBody(request, MAX_FILTER_CHARS)
      if (Object.keys(body).length) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid metrics request.')
      const owner = monitoringOwner(request.headers.get('authorization'))
      const now = Date.now()
      const cached = metricsCache.get(owner)
      if (cached && now - cached.checkedAt < METRICS_CACHE_MS) return response(HTTP_STATUS.ok, cached.result, origin)
      const scope = incidentScope('24h', now)
      const result = await reader.metrics?.(scope, context) ?? unavailable
      const payload = { schemaVersion: 1, ...scope, ...result }
      if (result.status === 'available') {
        if (metricsCache.size >= MAX_METRICS_CONTEXTS) metricsCache.clear()
        metricsCache.set(owner, { checkedAt: now, result: payload })
      } else context.warn('Admin service observations unavailable', result.reason)
      return response(HTTP_STATUS.ok, payload, origin)
    },
  })
  const runtime = createAdminRouteHandler({
    methods: ['POST'],
    errorMessage: 'Runtime observations unavailable.',
    handle: async (request, context, origin) => {
      const body = await readBody(request, MAX_FILTER_CHARS)
      if (Object.keys(body).length) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid runtime evidence request.')
      const scope = incidentScope('24h', Date.now())
      const result = await reader.runtime?.(scope, context) ?? unavailable
      return response(HTTP_STATUS.ok, { schemaVersion: 1, ...scope, ...result }, origin)
    },
  })
  return { list, detail, metrics, runtime, tracking: createIncidentTrackingHandler(snapshots, trackingStore ?? cosmosIncidentTracking()) }
}

export function createIncidentListHandler(reader: IncidentReader) { return createIncidentHandlers(reader).list }

const handlers = createIncidentHandlers(createAzureIncidentReader(), cosmosIncidentTracking())
export const adminIncidentListHandler = handlers.list

registerHttp('trackForgeAdminIncidentsList', {
  methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/incidents/list', handler: handlers.list,
})
registerHttp('trackForgeAdminIncidentsDetail', {
  methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/incidents/detail', handler: handlers.detail,
})
registerHttp('trackForgeAdminOperationsMetrics', {
  methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/operations/metrics', handler: handlers.metrics,
})

registerHttp('trackForgeAdminRuntimeEvidence', {
  methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/incidents/runtime', handler: handlers.runtime,
})

registerHttp('trackForgeAdminIncidentTracking', {
  methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/incidents/tracking', handler: handlers.tracking,
})
