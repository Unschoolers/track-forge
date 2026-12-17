import { button, createUiSurface, element } from '@/ui/dom'
import { playerRecord, validCount } from '../playerData'
import { incidentException } from './incidentException'
import type { DetailRequest } from './incidentDetail'

const LIMIT = 30
const LABELS = { timer: 'Background job exception', 'successful-http': 'Exception during successful HTTP response',
  unmatched: 'Unmatched application exception', platform: 'Azure exception telemetry' } as const

function optionalText(value: unknown) {
  return typeof value === 'string' && value.length > 0 && value.length <= 165 ? value : undefined
}

function decodeRow(value: unknown) {
  const row = playerRecord(value)
  if (!row || typeof row.time !== 'string' || !Number.isFinite(Date.parse(row.time)) ||
    !validCount(row.samples) || !row.samples) throw new Error('Invalid runtime observation.')
  const category = Object.keys(LABELS).find(key => key === row.category) as keyof typeof LABELS | undefined
  if (!category) throw new Error('Invalid runtime category.')
  return { time: new Date(row.time).toISOString(), category, operation: optionalText(row.operation), samples: row.samples,
    operationId: typeof row.operationId === 'string' && /^[0-9a-f]{16,32}$/i.test(row.operationId) ? row.operationId : undefined,
    httpStatus: typeof row.httpStatus === 'number' && Number.isInteger(row.httpStatus) && row.httpStatus >= 100 && row.httpStatus <= 599 ? row.httpStatus : undefined,
    hostType: optionalText(row.hostType), exception: incidentException(row.exception) }
}

function decode(value: unknown) {
  const data = playerRecord(value)
  if (data?.schemaVersion === 1 && data.status === 'unavailable') {
    if (data.reason === 'monitoring-not-configured') throw new Error('Runtime monitoring is not configured.')
    if (data.reason === 'monitoring-busy') throw new Error('Runtime monitoring is busy. Retry shortly.')
    throw new Error('Runtime monitoring read failed. Check Application Insights query and access.')
  }
  if (data?.schemaVersion !== 1 || data.status !== 'available') throw new Error('Runtime observations unavailable.')
  const evidence = playerRecord(data.evidence)
  if (!evidence || !Array.isArray(evidence.rows) || evidence.rows.length > LIMIT || typeof evidence.truncated !== 'boolean') {
    throw new Error('Invalid runtime evidence.')
  }
  return { rows: evidence.rows.map(decodeRow), truncated: evidence.truncated }
}

function renderRow(row: ReturnType<typeof decodeRow>) {
  const item = element('li', 'admin-occurrence')
  item.append(element('strong', '', LABELS[row.category]), element('p', '', row.operation ?? row.hostType ?? 'Operation unknown'),
    element('p', 'admin-muted', new Date(row.time).toLocaleString()),
    element('code', '', row.operationId ?? 'Operation ID unavailable'))
  if (row.exception) {
    const details = element('details', 'admin-exception-details')
    details.append(element('summary', '', 'Exception and stack trace'), element('pre', 'admin-exception-evidence', JSON.stringify(row.exception, undefined, 2)))
    item.append(details)
  }
  return item
}

export function createRuntimeEvidence(request: DetailRequest, isCurrent: () => boolean) {
  const root = createUiSurface('section', 'admin-case admin-operations-health', 'dense')
  const status = element('p', 'admin-muted', 'Load the last 24 hours of exception observations.')
  status.setAttribute('role', 'status')
  const results = element('div')
  let pending = false
  const load = button('Load runtime evidence', 'admin-runtime-load', () => { void refresh() }, 'tf-menu-action')
  root.append(element('p', 'admin-kicker', 'ADDITIONAL EVIDENCE'), element('h2', '', 'Runtime exceptions'),
    element('p', 'admin-muted', 'Background jobs, exceptions in successful responses, unmatched traces and Azure exceptions. May overlap with HTTP incidents; do not add the counts.'), load, status, results)
  async function refresh() {
    if (pending || !isCurrent()) return
    pending = true
    load.disabled = true
    results.replaceChildren()
    status.textContent = 'Reading runtime evidence…'
    try {
      const report = decode(await request({}))
      if (!isCurrent()) return
      const list = element('ol', 'admin-occurrence-list')
      list.append(...report.rows.map(renderRow))
      status.textContent = report.rows.length ? (report.truncated ? 'Most recent 30 observations. More may exist.' : 'Returned exception observations.') : 'No matching exceptions observed. This does not establish health.'
      results.append(list, button('Copy runtime report', 'admin-runtime-copy', () => { void copy(report) }, 'tf-menu-action'))
    } catch (error) {
      if (isCurrent()) status.textContent = error instanceof Error ? error.message : 'Runtime evidence unavailable. Retry to refresh.'
    } finally {
      pending = false
      load.disabled = false
    }
  }
  async function copy(report: ReturnType<typeof decode>) {
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, undefined, 2))
      if (isCurrent()) status.textContent = 'Runtime report copied.'
    } catch {
      if (isCurrent()) status.textContent = 'Clipboard unavailable. Copy the displayed evidence manually.'
    }
  }
  return root
}
