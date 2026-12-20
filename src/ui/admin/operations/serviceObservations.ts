import { createUiSurface, element } from '@/ui/dom'
import { adminStatus } from '../adminComponents'
import { playerRecord, validCount } from '../playerData'
import type { DetailRequest } from './incidentDetail'

const SERVICES = [
  ['Race verification', ['Replay verification', 'Ranked race authorization', 'Ranked race submission', 'Owned ghost authorization', 'Owned ghost verification', 'Ranked leaderboard', 'Ranked ghost retrieval']],
  ['Rewards & Cup reconciliation', ['Reward acceptance', 'Reward reconciliation']],
  ['Career / cloud progress', ['Career authorization', 'Career finish', 'Career receipt', 'Career reward claim']],
  ['Authentication', ['Authentication', 'Authentication exchange', 'Authentication refresh', 'Authentication logout']],
] as const

const METRIC_LIMIT = 250

function metric(value: unknown) {
  const row = playerRecord(value)
  if (!row || typeof row.operation !== 'string' || !validCount(row.observed) || !validCount(row.estimated) ||
    !validCount(row.failures) || !validCount(row.estimatedFailures) || !validCount(row.latencySamples) ||
    typeof row.lastSeen !== 'string' || !Number.isFinite(Date.parse(row.lastSeen))) throw new Error('Invalid service observation.')
  if (!row.observed || row.estimated < row.observed || row.failures > row.observed ||
    row.estimatedFailures > row.estimated || row.latencySamples > row.observed) throw new Error('Invalid service counts.')
  return { operation: row.operation, observed: row.observed, estimated: row.estimated, failures: row.failures,
    estimatedFailures: row.estimatedFailures, latencySamples: row.latencySamples,
    p50: latency(row.p50), p95: latency(row.p95), lastSeen: new Date(row.lastSeen).toLocaleString() }
}

function latency(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? `${Math.round(value)} ms` : 'Unknown'
}

export function decodeServiceObservations(value: unknown) {
  const data = playerRecord(value)
  if (data?.schemaVersion !== 1 || data.status !== 'available' || !Array.isArray(data.evidence) ||
    data.evidence.length > METRIC_LIMIT || typeof data.from !== 'string' || typeof data.to !== 'string' ||
    !Number.isFinite(Date.parse(data.from)) || !Number.isFinite(Date.parse(data.to))) throw new Error('Service observations unavailable.')
  return { rows: data.evidence.map(metric), from: new Date(data.from).toLocaleString(), to: new Date(data.to).toLocaleString() }
}

function operation(row: ReturnType<typeof metric>) {
  const item = element('div', 'admin-service-operation')
  item.append(element('strong', '', row.operation),
    element('p', '', `${row.estimatedFailures} / ${row.estimated} estimated requests failed · ${row.failures} / ${row.observed} observed`),
    element('p', 'admin-muted', `p50 ${row.p50} · p95 ${row.p95} · ${row.latencySamples} latency samples`),
    element('p', 'admin-muted', `Last observed ${row.lastSeen}`))
  return item
}

function service(name: string, rows: ReturnType<typeof metric>[], available: boolean) {
  const root = createUiSurface('div', 'admin-operations-service', 'dense')
  const failed = rows.some(row => row.failures > 0)
  const status = !available ? 'Unknown' : !rows.length ? 'No data' : failed ? 'Failures observed' : 'No matching failures'
  const heading = element('div', 'admin-operations-service-heading')
  heading.append(element('strong', '', name), adminStatus(status, failed ? 'attention' : 'neutral'))
  root.append(heading)
  if (!rows.length) root.append(element('p', 'admin-muted', 'No current service health evidence.'))
  else {
    const details = element('details', 'admin-system-details')
    details.append(element('summary', '', 'Request metrics'), ...rows.map(operation))
    root.append(details)
  }
  return root
}

function renderServices(root: HTMLElement, rows: ReturnType<typeof metric>[], available: boolean) {
  const other = rows.filter(row => !SERVICES.some(([, operations]) => operations.some(id => id === row.operation)))
  root.replaceChildren(...SERVICES.map(([name, operations]) => service(name, rows.filter(row => operations.some(id => id === row.operation)), available)),
    service('Other API operations', other, available))
}

export function createServiceObservations(request: DetailRequest, isCurrent: () => boolean) {
  const panel = createUiSurface('section', 'admin-case admin-operations-health', 'dense')
  const state = element('p', 'admin-muted', 'Checking recent service observations…')
  state.setAttribute('role', 'status')
  const grid = element('div', 'admin-operations-grid')
  renderServices(grid, [], false)
  panel.append(element('h2', '', 'Service observations'), state, grid,
    element('p', 'admin-muted', 'Request telemetry, not end-to-end health. Cosmos RU and cost are unknown.'))
  async function load() {
    try {
      const result = decodeServiceObservations(await request({}))
      if (!isCurrent()) return
      state.textContent = `24-hour window · ${result.from} – ${result.to} (local time)`
      renderServices(grid, result.rows, true)
    } catch {
      if (isCurrent()) state.textContent = 'Service monitoring unavailable. Health cannot be inferred.'
    }
  }
  if (isCurrent()) void load()
  return panel
}
