import { createHealthPanel } from '../healthPanel'
import { element } from '@/ui/dom'
import { createDependencyHealth, serviceRow } from './dependencyHealth'
import { createIncidentFeed } from './incidentFeed'
import { createProductionStatus } from './productionStatus'

type Request = (body?: Record<string, unknown>) => Promise<unknown>
type OperationsRequest = (route: 'operations/health' | 'incidents/list', body: Record<string, unknown>) => Promise<unknown>

export function createOperationsPanel(request: Request, isCurrent: () => boolean, operationsRequest: OperationsRequest) {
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
  const workspace = element('div', 'admin-operations-workspace')
  workspace.append(createIncidentFeed(body => operationsRequest('incidents/list', body), isCurrent, production.setIncidents),
    createDependencyHealth(() => operationsRequest('operations/health', {}), isCurrent, production.setStorage, apiRow))
  panel.append(production.element, workspace, diagnostics)
  return panel
}
