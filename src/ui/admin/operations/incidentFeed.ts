import { attachIncidentTracking, createIncidentCheck } from './incidentTracking'
import { adminStatus } from '../adminComponents'
import { button, createUiSurface, element } from '@/ui/dom'
import './operations.css'
import type { IncidentSummary } from './productionStatus'
import { attachIncidentDetail, type DetailRequest } from './incidentDetail'

const WINDOWS = ['24h', '7d', '30d'] as const
type Window = typeof WINDOWS[number]
export interface IncidentFilters { window?: Window; severity?: string; service?: string; review?: 'all' | 'unchecked' | 'checked' }
interface FeedOptions { track: DetailRequest; filters: IncidentFilters | undefined; onChecked?: () => void }
const MAX_GROUPS = 25
const UUID = /^[0-9a-f-]{36}$/i
const CURSOR = /^[0-9a-f-]{36}:(?:all|rewards|career|authentication|verification|other):(?:all|degraded|informational):(?:(?:all|unchecked|checked):)?\d{1,3}$/i
const STAGES = ['request', 'podium', 'standings', 'inventory', 'settlement', 'entitlements', 'authorization', 'finish', 'receipt']
const REASONS = ['upstream-throttled', 'timeout', 'service-error']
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

function nonnegative(value: unknown) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Error('Invalid incident total.')
  return value
}

function decodeGroup(value: unknown) {
  const row = record(value)
  if (typeof row.operation !== 'string' || !row.operation || row.operation.length > 165 || row.severity !== 'attention') {
    throw new Error('Invalid incident group.')
  }
  const code = count(row.code)
  const observed = count(row.observed)
  const estimated = count(row.estimated)
  if (estimated < observed) throw new Error('Invalid incident count.')
  return { operation: row.operation, code, observed, estimated, checked: row.checked === true, firstSeen: date(row.firstSeen), lastSeen: date(row.lastSeen),
    reference: typeof row.reference === 'string' && UUID.test(row.reference) ? row.reference : undefined,
    classification: row.classification === 'degraded' ? 'degraded' : 'informational',
    stage: STAGES.find(stage => stage === row.stage) ?? 'unknown', reason: REASONS.find(reason => reason === row.reason) ?? 'unknown',
    fingerprint: typeof row.fingerprint === 'string' && /^[0-9a-f]{64}$/.test(row.fingerprint) ? row.fingerprint : undefined }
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
  const summary = evidence.summary === undefined ? undefined : record(evidence.summary)
  const groups = evidence.groups.map(decodeGroup)
  const nextCursor = evidence.nextCursor
  if (nextCursor !== undefined && (typeof nextCursor !== 'string' || !CURSOR.test(nextCursor))) throw new Error('Invalid incident cursor.')
  return { status: 'available' as const, groups, truncated: evidence.truncated, nextCursor,
    matchingGroups: evidence.matchingGroups === undefined ? groups.length : nonnegative(evidence.matchingGroups),
    totalGroups: summary ? nonnegative(summary.groups) : groups.length,
    totalEstimated: summary ? nonnegative(summary.estimated) : groups.reduce((sum, row) => sum + row.estimated, 0),
    reviewSummary: decodeReviewSummary(summary), reviewAvailable: evidence.reviewStatus !== 'unavailable',
    from: date(data.from), to: date(data.to) }
}

function decodeReviewSummary(summary: Record<string, unknown> | undefined) {
  if (!summary || summary.uncheckedGroups === undefined || summary.checkedGroups === undefined ||
    summary.uncheckedDegradedGroups === undefined || summary.uncheckedRewardReconciliationGroups === undefined) return undefined
  const uncheckedGroups = nonnegative(summary.uncheckedGroups)
  const checkedGroups = nonnegative(summary.checkedGroups)
  const uncheckedDegradedGroups = nonnegative(summary.uncheckedDegradedGroups)
  const uncheckedRewardReconciliationGroups = nonnegative(summary.uncheckedRewardReconciliationGroups)
  if (uncheckedGroups + checkedGroups !== summary.groups || uncheckedDegradedGroups > uncheckedGroups ||
    uncheckedRewardReconciliationGroups > uncheckedDegradedGroups) throw new Error('Invalid review summary.')
  return { uncheckedGroups, checkedGroups, uncheckedDegradedGroups, uncheckedRewardReconciliationGroups }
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

interface IncidentActions {
  detail: DetailRequest | undefined
  tracking: DetailRequest | undefined
  current: () => boolean
  onChecked: () => void
  refresh: () => void
  reviewAvailable: boolean
}

function incidentRow(row: ReturnType<typeof decodeGroup>, actions: IncidentActions) {
  const { detail: request, tracking, current, onChecked, refresh, reviewAvailable } = actions
  const item = createUiSurface('article', 'admin-operations-group', 'dense')
  const title = element('div', 'admin-incident-title')
  const symptom = row.code === HTTP_THROTTLED ? 'Request throttled' : 'Server request failed'
  title.append(element('h3', '', OPERATION_TITLES[row.operation] ?? row.operation), adminStatus(symptom, !row.checked && row.classification === 'degraded' ? 'attention' : 'neutral'))
  item.append(title, element('p', '', incidentDescription(row.operation)),
    element('p', 'admin-muted', `Last observed ${row.lastSeen}`))
  const details = element('details', 'admin-incident-details')
  details.append(element('summary', '', 'Investigate'),
    element('p', '', `${row.operation} · HTTP ${row.code} · ${row.classification}`),
    element('p', 'admin-incident-count', `${row.observed} observed · ${row.estimated} estimated requests`),
    element('p', 'admin-muted', `First observed ${row.firstSeen}`),
    element('p', 'admin-muted', row.stage === 'unknown' ? 'HTTP symptom only. Failure stage, root cause and affected players are not established.' : `Recorded stage: ${row.stage} · Reason: ${row.reason}. Root cause and affected players are not established.`),
    element('p', '', 'Next step: compare the operation and observation time with production logs before retrying or changing rewards.'))
  if (row.fingerprint) details.append(element('p', 'admin-muted', `Stack fingerprint: ${row.fingerprint.slice(0, 12)}`))
  if (request && row.reference) attachIncidentDetail(details, row.reference, request, { operation: row.operation, code: row.code, observed: row.observed, estimated: row.estimated, firstSeen: row.firstSeen, lastSeen: row.lastSeen, stage: row.stage, reason: row.reason, fingerprint: row.fingerprint }, current)
  if (tracking && row.reference) attachIncidentTracking(details, row.reference, tracking, current, onChecked)
  if (row.checked) item.append(element('p', 'admin-muted', 'Checked'))
  else if (tracking && row.reference && reviewAvailable) item.append(createIncidentCheck(row.reference, tracking, current, onChecked, refresh))
  item.append(details)
  return item
}

function setFeedState(state: HTMLElement, headline: string, detail: string, tone: 'neutral' | 'attention') {
  state.dataset.tone = tone
  state.replaceChildren(element('strong', 'admin-incident-state-title', headline), element('p', 'admin-muted', detail))
}

interface FeedRenderTargets { state: HTMLElement; rows: HTMLElement }

function renderFeed(data: ReturnType<typeof decodeFeed>, { state, rows }: FeedRenderTargets, actions: IncidentActions, review: string) {
  if (data.status === 'unavailable') {
    setFeedState(state, 'Monitoring unavailable', monitoringAdvice(data.reason), 'attention')
    return
  }
  const period = `${data.from} – ${data.to} (local time)${data.reviewAvailable ? '' : '. Review tracking unavailable. Checked status may be incomplete'}`
  if (!data.groups.length) {
    setFeedState(state, review === 'unchecked' ? 'No unchecked incidents match' : review === 'checked' ? 'No checked incidents match' : 'No matching failures observed', `${period}. ${data.truncated ? 'Snapshot capped; more groups may exist. ' : ''}This does not establish service health.`, 'neutral')
    return
  }
  const countLabel = data.matchingGroups === 1 ? 'failure group' : 'failure groups'
  const shown = data.truncated ? 'Snapshot limit reached; more results exist.' : data.nextCursor ? 'More matching groups available.' : 'End of matching groups.'
  setFeedState(state, `${data.matchingGroups} ${countLabel} observed`, `${period}. ${shown}`, review === 'checked' ? 'neutral' : 'attention')
  rows.replaceChildren(...data.groups.map(row => incidentRow(row, actions)))
}

function summarizeFeed(data: ReturnType<typeof decodeFeed>, window: Window): IncidentSummary {
  const windowLabel = WINDOW_LABELS[window]
  if (data.status === 'unavailable') return { status: 'unavailable', windowLabel }
  const estimated = data.totalEstimated
  if (!Number.isSafeInteger(estimated)) throw new Error('Invalid total estimate.')
  return { status: 'available', windowLabel, groups: data.totalGroups, estimated, truncated: data.truncated, ...(data.reviewAvailable ? { uncheckedGroups: data.reviewSummary?.uncheckedGroups ?? data.totalGroups } : {}) }
}

/** Summarize the returned page of degraded observations for Home. */
export function decodeHomeIncidents(value: unknown) {
  const data = decodeFeed(value, '24h')
  if (data.status === 'unavailable') return { status: 'unavailable' as const }
  const degraded = data.groups.filter(group => group.classification === 'degraded')
  const unchecked = degraded.filter(group => !data.reviewAvailable || !group.checked)
  const fallback = { uncheckedGroups: data.totalGroups, checkedGroups: 0, uncheckedDegradedGroups: unchecked.length,
    uncheckedRewardReconciliationGroups: unchecked.filter(group => group.operation === 'Reward reconciliation').length }
  return { status: 'available' as const, windowLabel: '24 hours', groups: degraded.length,
    rewardReconciliationGroups: degraded.filter(group => group.operation === 'Reward reconciliation').length,
    ...(data.reviewAvailable ? data.reviewSummary ?? fallback : fallback), truncated: data.truncated || Boolean(data.nextCursor) }
}

function filterSelect(label: string, entries: readonly (readonly [string, string])[]) {
  const root = element('label', 'admin-incident-filter', label)
  const select = element('select', 'admin-announcement-input')
  for (const [value, title] of entries) {
    const option = element('option', '', title)
    option.value = value
    select.append(option)
  }
  root.append(select)
  return { root, select }
}

function createFeedFilters(filters: IncidentFilters | undefined, onChange: () => void) {
  const service = filterSelect('Service', [['all', 'All services'], ['rewards', 'Rewards & Cup'], ['career', 'Career'], ['authentication', 'Authentication'], ['verification', 'Verification'], ['other', 'Other API operations']])
  const severity = filterSelect('Severity', [['all', 'All observations'], ['degraded', 'Degraded'], ['informational', 'Informational']])
  const review = filterSelect('Review', [['unchecked', 'Unchecked'], ['checked', 'Checked history'], ['all', 'All observations']])
  service.select.value = filters?.service ?? 'all'
  severity.select.value = filters?.severity ?? 'all'
  review.select.value = filters?.review ?? 'unchecked'
  const disclosure = element('details', 'admin-incident-filter-disclosure')
  const summary = element('summary')
  const options = element('div', 'admin-incident-filters')
  options.append(service.root, severity.root, review.root)
  disclosure.append(summary, options)

  function summarize() {
    const active = [review.select, ...[service.select, severity.select].filter(select => select.value !== 'all')]
    const labels = active.map(select => select.selectedOptions[0]?.textContent)
    summary.textContent = ['Filters', ...labels].join(' · ')
  }
  disclosure.open = service.select.value !== 'all' || severity.select.value !== 'all' || review.select.value !== 'unchecked'
  summarize()
  for (const { select } of [service, severity, review]) {
    select.addEventListener('change', () => {
      disclosure.open = true
      summarize()
      onChange()
    })
  }
  return { service, severity, review, disclosure }
}

export function createIncidentFeed(request: DetailRequest, isCurrent: () => boolean, onSummary?: (summary: IncidentSummary) => void,
  detailRequest?: DetailRequest, config?: FeedOptions) {
  const panel = createUiSurface('section', 'admin-case admin-operations-incidents', 'dense')
  const filter = createUiSurface('div', 'admin-category admin-operations-windows')
  filter.setAttribute('role', 'group')
  filter.setAttribute('aria-label', 'Observation window')
  const filters = config?.filters
  let selectedWindow: Window = filters?.window ?? '24h'
  const { service, severity, review, disclosure } = createFeedFilters(filters, () => { void load(selectedWindow) })
  const state = element('div', 'admin-incident-state')
  state.setAttribute('role', 'status')
  const rows = element('div', 'admin-incident-list')
  const pagination = element('div', 'admin-actions')
  let pending = false
  let refreshQueued = false
  const controls = WINDOWS.map(window => button(WINDOW_LABELS[window], `admin-incidents-${window}`,
    () => { void load(window) }, 'tf-menu-action'))
  filter.append(...controls)
  panel.append(element('h2', '', 'Incident log'), filter, disclosure, state, rows, pagination)
  function setBusy(busy: boolean) {
    pending = busy
    service.select.disabled = severity.select.disabled = review.select.disabled = busy
    for (const [index, control] of controls.entries()) {
      control.disabled = busy
      control.setAttribute('aria-pressed', String(WINDOWS[index] === selectedWindow))
    }
  }
  function query(window: Window, cursor?: string) {
    return { window, review: review.select.value, ...(service.select.value !== 'all' ? { service: service.select.value } : {}),
      ...(severity.select.value !== 'all' ? { severity: severity.select.value } : {}), ...(cursor ? { cursor } : {}) }
  }
  function showPages(data: ReturnType<typeof decodeFeed>, cursor?: string) {
    if (data.status !== 'available') return
    if (cursor) pagination.append(button('First page', 'admin-incidents-first', () => { void load(selectedWindow) }, 'tf-menu-action'))
    if (data.nextCursor) pagination.append(button('Next page', 'admin-incidents-next', () => { void load(selectedWindow, data.nextCursor) }, 'tf-menu-action'))
  }
  function onChecked() {
    config?.onChecked?.()
    refresh()
  }
  function refresh() {
    if (pending) refreshQueued = true
    else void load(selectedWindow)
  }
  async function load(window: Window, cursor?: string) {
    if (pending || !isCurrent()) return
    selectedWindow = window
    if (filters) Object.assign(filters, { window, service: service.select.value, severity: severity.select.value, review: review.select.value })
    setBusy(true)
    onSummary?.({ status: 'loading', windowLabel: WINDOW_LABELS[window] })
    setFeedState(state, 'Loading observations…', 'Reading production monitoring.', 'neutral')
    rows.replaceChildren()
    pagination.replaceChildren()
    try {
      const data = decodeFeed(await request(query(window, cursor)), window)
      if (!isCurrent()) return
      onSummary?.(summarizeFeed(data, window))
      renderFeed(data, { state, rows }, { detail: detailRequest, tracking: config?.track, current: isCurrent,
        onChecked, refresh, reviewAvailable: data.status === 'available' && data.reviewAvailable }, review.select.value)
      showPages(data, cursor)
    } catch {
      if (isCurrent()) {
        onSummary?.({ status: 'unavailable', windowLabel: WINDOW_LABELS[window] })
        setFeedState(state, 'Incident observations unavailable', 'Refresh to retry or restart the expired page.', 'attention')
      }
    } finally {
      setBusy(false)
      if (refreshQueued) { refreshQueued = false; refresh() }
    }
  }
  void load(selectedWindow)
  return panel
}
