import { createRuntimeEvidence } from './runtimeEvidence'
import { createHealthPanel } from '../healthPanel'
import { element } from '@/ui/dom'
import { createDependencyHealth, serviceRow } from './dependencyHealth'
import { createIncidentFeed, type IncidentFilters } from './incidentFeed'
import { createProductionStatus } from './productionStatus'
import { createServiceObservations } from './serviceObservations'
import { createCupVerificationRecovery } from './cupVerificationRecovery'
import { createStudioNavigation } from '../studioNavigation'

type Request = (body?: Record<string, unknown>) => Promise<unknown>
type OperationsRequest = (route: 'operations/cup-verification' | 'operations/health' | 'incidents/list' | 'incidents/detail' | 'operations/metrics' | 'incidents/runtime' | 'incidents/tracking', body: Record<string, unknown>) => Promise<unknown>

export function createOperationsPanel(request: Request, isCurrent: () => boolean, operationsRequest: OperationsRequest, filters?: IncidentFilters, onChecked?: () => void) {
  const panel = element('div', 'admin-operations-page')
  const production = createProductionStatus()
  const apiRow = element('div')
  apiRow.append(serviceRow('Game API', 'Checking', 'Testing the admin connection.', 'neutral'))
  const api = createHealthPanel(request, isCurrent, state => {
    production.setApi(state)
    const reachable = state === 'reachable'
    apiRow.replaceChildren(serviceRow('Game API', reachable ? 'API reachable' : 'Unavailable',
      reachable ? 'Admin connection verified.' : 'The admin connection could not be verified.',
      reachable ? 'healthy' : 'attention'))
  })
  const diagnostics = element('details', 'admin-operations-diagnostics')
  diagnostics.append(element('summary', '', 'Technical diagnostics'), api)
  const checks = element('div', 'admin-operations-checks')
  checks.append(createDependencyHealth(() => operationsRequest('operations/health', {}), isCurrent, production.setStorage, apiRow),
    createServiceObservations(body => operationsRequest('operations/metrics', body), isCurrent),
    createCupVerificationRecovery(body => operationsRequest('operations/cup-verification', body), isCurrent), diagnostics)
  const incidents = createIncidentFeed(body => operationsRequest('incidents/list', body), isCurrent, production.setIncidents,
    body => operationsRequest('incidents/detail', body), { track: body => operationsRequest('incidents/tracking', body), filters, ...(onChecked ? { onChecked } : {}) })
  const runtime = createRuntimeEvidence(body => operationsRequest('incidents/runtime', body), isCurrent)
  const navigation = createStudioNavigation([incidents, checks, runtime], ['Incidents', 'Services', 'Runtime'], 0, 'operations')
  panel.append(production.element, navigation.element, incidents, checks, runtime)
  return Object.assign(panel, { services: checks })
}
