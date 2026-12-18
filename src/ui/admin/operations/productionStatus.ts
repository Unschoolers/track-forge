import { createUiSurface, element } from '@/ui/dom'

export type CheckState = 'checking' | 'reachable' | 'unavailable'
export type IncidentSummary =
  | { status: 'loading' | 'unavailable'; windowLabel: string }
  | { status: 'available'; windowLabel: string; groups: number; estimated: number; truncated: boolean; uncheckedGroups?: number }

interface StatusEvidence {
  api: CheckState
  storage: CheckState
  incidents: IncidentSummary
}

function statusMessage({ api, storage, incidents }: StatusEvidence) {
  if (api === 'unavailable') return { title: 'Needs attention', detail: 'The admin API could not be reached. Check your connection and the API.', tone: 'attention' }
  if (storage === 'unavailable') return { title: 'Needs attention', detail: 'The database metadata check could not complete. Investigate storage connectivity.', tone: 'attention' }
  if (incidents.status === 'available' && incidents.groups > 0 && incidents.uncheckedGroups === 0 && !incidents.truncated) {
    return { title: 'All observed incidents checked', detail: 'The observed groups have been checked. Service health remains unverified.', tone: 'neutral' }
  }
  if (incidents.status === 'available' && incidents.groups > 0) return { title: 'Needs attention', detail: 'Request failures were observed. Review the issues below; filters affect only the list.', tone: 'attention' }
  if (incidents.status === 'unavailable') return { title: 'Limited visibility', detail: 'Monitoring is unavailable. Current player impact cannot be determined.', tone: 'neutral' }
  if (api === 'checking' || storage === 'checking' || incidents.status === 'loading') return { title: 'Checking production…', detail: 'Reading service checks and recent failures.', tone: 'neutral' }
  return { title: 'No matching failures observed', detail: 'The monitored requests show no matching failures. Other services are not fully verified.', tone: 'neutral' }
}

function metric(label: string, value: string, note: string) {
  const node = element('div', 'admin-production-metric')
  node.append(element('span', 'admin-muted', label), element('strong', '', value), element('small', 'admin-muted', note))
  return node
}

export function createProductionStatus() {
  const root = createUiSurface('section', 'admin-case admin-production-status', 'dense')
  const status = element('div', 'admin-production-headline')
  status.setAttribute('role', 'status')
  const metrics = element('div', 'admin-production-metrics')
  const evidence: StatusEvidence = { api: 'checking', storage: 'checking', incidents: { status: 'loading', windowLabel: '24 hours' } }
  root.append(element('p', 'admin-kicker', 'RACE CONTROL'), element('h2', '', 'Production status'), status, metrics)

  function render() {
    const message = statusMessage(evidence)
    root.dataset.tone = message.tone
    status.replaceChildren(element('strong', '', message.title), element('p', 'admin-muted', message.detail))
    const feed = evidence.incidents
    const value = feed.status === 'available' ? feed.estimated.toLocaleString() : '—'
    const scope = feed.status === 'available' && feed.truncated ? 'Bounded snapshot only' : 'Monitored requests only'
    metrics.replaceChildren(metric('Failed requests', value, feed.status === 'available' ? `Estimated · ${feed.windowLabel} · ${scope}` : 'No current estimate'),
      metric('Affected players', '—', 'Not established'))
  }

  render()
  return {
    element: root,
    setApi(state: CheckState) { evidence.api = state; render() },
    setStorage(state: CheckState) { evidence.storage = state; render() },
    setIncidents(summary: IncidentSummary) { evidence.incidents = summary; render() },
  }
}
