import { app } from '@azure/functions'
import { createAdminRouteHandler } from '../adminRoute.js'
import { readBody, response } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { createAzureIncidentReader, type IncidentReader } from './azureIncidentReader.js'
import { incidentScope, readIncidentWindow } from './incidentQuery.js'

const MAX_FILTER_CHARS = 128

export function createIncidentListHandler(reader: IncidentReader) {
  return createAdminRouteHandler({
    methods: ['POST'],
    errorMessage: 'Incident observations unavailable.',
    handle: async (request, context, origin) => {
      const window = readIncidentWindow(await readBody(request, MAX_FILTER_CHARS))
      const scope = incidentScope(window, Date.now())
      const result = await reader.read(scope)
      if (result.status === 'unavailable') context.warn('Admin incident observations unavailable', result.reason)
      return response(HTTP_STATUS.ok, { schemaVersion: 1, window, ...scope, ...result }, origin)
    },
  })
}

export const adminIncidentListHandler = createIncidentListHandler(createAzureIncidentReader())

app.http('trackForgeAdminIncidentsList', {
  methods: ['POST', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/incidents/list', handler: adminIncidentListHandler,
})
