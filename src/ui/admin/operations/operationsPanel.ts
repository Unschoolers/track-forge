import { createHealthPanel } from '../healthPanel'
import { element } from '@/ui/dom'
import { createDependencyHealth } from './dependencyHealth'
import { createIncidentFeed } from './incidentFeed'

type Request = (body?: Record<string, unknown>) => Promise<unknown>
type OperationsRequest = (route: 'operations/health' | 'incidents/list', body: Record<string, unknown>) => Promise<unknown>

export function createOperationsPanel(request: Request, isCurrent: () => boolean, operationsRequest: OperationsRequest) {
  const panel = element('div', 'admin-operations-page')
  const api = createHealthPanel(request, isCurrent)
  const workspace = element('div', 'admin-operations-workspace')
  workspace.append(createIncidentFeed(body => operationsRequest('incidents/list', body), isCurrent),
    createDependencyHealth(() => operationsRequest('operations/health', {}), isCurrent))
  panel.append(api, workspace)
  return panel
}
