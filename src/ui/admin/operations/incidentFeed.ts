import { adminStatus } from '../adminComponents'
import { button, createUiSurface, element } from '@/ui/dom'
import './operations.css'
import type { IncidentSummary } from './productionStatus'

const WINDOWS = ['24h', '7d', '30d'] as const
type Window = typeof WINDOWS[number]
const MAX_GROUPS = 25
const HTTP_THROTTLED = 429

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid incident response.')
  return value as Record<string, unknown>
}

function date(value: unknown) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) throw new Error('Invalid incident date.')
  return new Date(value).toLocaleString()
}

function count(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) throw new Error('Invalid incident count.')
  return value
}

function decodeGroup(value: unknown) {
  const row = record(value)
  if (typeof row.operation !== 'string' || !row.operation || row.operation.length > 80 || row.severity !== 'attention') {
    throw new Error('Invalid incident group.')
  }
  const code = count(row.code)
  const observed = count(row.observed)
  const estimated = count(row.estimated)
  if (estimated < observed) throw new Error('Invalid incident count.')
  return { operation: row.operation, code, observed, estimated, firstSeen: date(row.firstSeen), lastSeen: date(row.lastSeen) }
}

function decodeFeed(value: unknown, window: Window) {
  const data = record(value)
  if (data.schemaVersion !== 1 || data.window !== window) throw new Error('Invalid incident response.')
  if (data.status === 'unavailable') return { status: 'unavailable' as const, reason: data.reason }
  if (data.status !== 'available') throw new Error('Invalid incident status.')
  const evidence = record(data.evidence)
  if (!Array.isArray(evidence.groups) || evidence.groups.length > MAX_GROUPS || typeof evidence.truncated !== 'boolean') {
    throw new Error('Invalid incident evidence.')
  }
  return { status: 'available' as const, groups: evidence.groups.map(decodeGroup), truncated: evidence.truncated,
    from: date(data.from), to: date(data.to) }
}

const WINDOW_LABELS: Record<Window, string> = { '24h': '24 hours', '7d': '7 days', '30d': '30 days' }

const OPERATION_TITLES: Record<string, string> = {
  'Reward reconciliation': 'Reward processing',
  'Reward acceptance': 'Reward claim',
  'Career authorization': 'Starting a Career race',
  'Career finish': 'Saving Career race results',
}

function monitoringAdvice(reason: unknown): string {
  if (reason === 'monitoring-not-configured') return 'Connect production monitoring to see recent failures. Player impact is unknown.'
  if (reason === 'monitoring-busy') return 'A monitoring request is already running. Refresh to retry.'
  return 'Check the monitoring connection and refresh. Player impact is unknown.'
}

function incidentDescription(operation: string): string {
  if (operation.startsWith('Reward')) return 'Reward requests failed. Whether rewards were ultimately delivered is unknown.'
  if (operation.startsWith('Career')) return 'Career requests failed. Whether race progress was ultimately saved is unknown.'
  return 'Requests failed. The effect on players has not been established.'
}

function incidentRow(row: ReturnType<typeof decodeGroup>) {
  const item = createUiSurface('article', 'admin-operations-group', 'dense')
  const title = element('div', 'admin-incident-title')
  const symptom = row.code === HTTP_THROTTLED ? 'Request throttled' : 'Server request failed'
  title.append(element('h3', '', OPERATION_TITLES[row.operation] ?? row.operation), adminStatus(symptom, 'attention'))
  item.append(title, element('p', '', incidentDescription(row.operation)),
    element('p', 'admin-muted', `Last observed ${row.lastSeen}`))
  const details = element('details', 'admin-incident-details')
  details.append(element('summary', '', 'Investigate'),
    element('p', '', `${row.operation} · HTTP ${row.code}`),
    element('p', 'admin-incident-count', `${row.observed} observed · ${row.estimated} estimated requests`),
    element('p', 'admin-muted', `First observed ${row.firstSeen}`),
    element('p', 'admin-muted', 'HTTP symptom only. Failure stage, root cause and affected players are not established.'),
    element('p', '', 'Next step: compare the operation and observation time with production logs before retrying or changing rewards.'))
  item.append(details)
  return item
}

function setFeedState(state: HTMLElement, headline: string, detail: string, tone: 'neutral' | 'attention') {
  state.dataset.tone = tone
  state.replaceChildren(element('strong', 'admin-incident-state-title', headline), element('p', 'admin-muted', detail))
}

function renderFeed(data: ReturnType<typeof decodeFeed>, state: HTMLElement, rows: HTMLElement) {
  if (data.status === 'unavailable') {
    setFeedState(state, 'Monitoring unavailable', monitoringAdvice(data.reason), 'attention')
    return
  }
  const period = `${data.from} – ${data.to} (local time)`
  if (!data.groups.length) {
    setFeedState(state, 'No matching failures observed', `${period}. This does not establish service health.`, 'neutral')
    return
  }
  const countLabel = data.groups.length === 1 ? 'failure group' : 'failure groups'
  const shown = data.truncated ? 'Most recent groups only; more results exist.' : 'All matching groups shown.'
  setFeedState(state, `${data.groups.length} ${countLabel} observed`, `${period}. ${shown}`, 'attention')
  rows.replaceChildren(...data.groups.map(incidentRow))
}

function summarizeFeed(data: ReturnType<typeof decodeFeed>, window: Window): IncidentSummary {
  const windowLabel = WINDOW_LABELS[window]
  if (data.status === 'unavailable') return { status: 'unavailable', windowLabel }
  const estimated = data.groups.reduce((sum, row) => sum + row.estimated, 0)
  if (!Number.isSafeInteger(estimated)) throw new Error('Invalid total estimate.')
  return { status: 'available', windowLabel, groups: data.groups.length, estimated, truncated: data.truncated }
}

export function createIncidentFeed(request: (body: Record<string, unknown>) => Promise<unknown>, isCurrent: () => boolean, onSummary?: (summary: IncidentSummary) => void) {
  const panel = createUiSurface('section', 'admin-case admin-operations-incidents', 'dense')
  const filter = createUiSurface('div', 'admin-category admin-operations-windows')
  filter.setAttribute('role', 'group')
  filter.setAttribute('aria-label', 'Observation window')
  const state = element('div', 'admin-incident-state')
  state.setAttribute('role', 'status')
  const rows = element('div', 'admin-incident-list')
  let pending = false
  const controls = WINDOWS.map(window => button(WINDOW_LABELS[window], `admin-incidents-${window}`,
    () => { void load(window) }, 'tf-menu-action'))
  filter.append(...controls)
  panel.append(element('p', 'admin-kicker', 'INCIDENT LOG'), element('h2', '', 'What needs your attention'), filter, state, rows)
  async function load(window: Window) {
    if (pending || !isCurrent()) return
    pending = true
    controls.forEach((control, index) => {
      control.disabled = true
      control.setAttribute('aria-pressed', String(WINDOWS[index] === window))
    })
    onSummary?.({ status: 'loading', windowLabel: WINDOW_LABELS[window] })
    setFeedState(state, 'Loading observations…', 'Reading production monitoring.', 'neutral')
    rows.replaceChildren()
    try {
      const data = decodeFeed(await request({ window }), window)
      if (!isCurrent()) return
      onSummary?.(summarizeFeed(data, window))
      renderFeed(data, state, rows)
    } catch {
      if (isCurrent()) {
        onSummary?.({ status: 'unavailable', windowLabel: WINDOW_LABELS[window] })
        setFeedState(state, 'Incident observations unavailable', 'No incident conclusion can be drawn. Refresh to retry.', 'attention')
      }
    } finally {
      pending = false
      for (const control of controls) control.disabled = false
    }
  }
  void load('24h')
  return panel
}
