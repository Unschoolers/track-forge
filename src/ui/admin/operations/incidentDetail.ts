import { incidentException } from './incidentException'
import { button, element } from '@/ui/dom'
import { playerRecord, validCount } from '../playerData'

export type DetailRequest = (body: Record<string, unknown>) => Promise<unknown>
const MAX_OCCURRENCES = 50
const OPERATION_ID = /^[0-9a-f]{16,32}$/i
const VERSION = /^[0-9]{1,8}(?:\.[0-9]{1,8}){0,3}(?:-[a-zA-Z0-9.-]{1,24})?$/

function occurrence(value: unknown) {
  const row = playerRecord(value)
  if (!row || typeof row.time !== 'string' || !Number.isFinite(Date.parse(row.time)) ||
    !validCount(row.samples) || row.samples === 0) throw new Error('Invalid occurrence.')
  const exception = incidentException(row.exception)
  return {
    ...(exception ? { exception } : {}),
    time: new Date(row.time).toISOString(), samples: row.samples,
    operationId: typeof row.operationId === 'string' && OPERATION_ID.test(row.operationId) ? row.operationId : undefined,
    version: typeof row.version === 'string' && VERSION.test(row.version) ? row.version : undefined,
    durationMs: typeof row.durationMs === 'number' && Number.isFinite(row.durationMs) && row.durationMs >= 0 ? row.durationMs : undefined,
  }
}

function azureView(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 512) return undefined
  const pattern = /^https:\/\/portal\.azure\.com\/#resource\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[a-z0-9_.()-]+\/providers\/Microsoft\.Insights\/components\/[a-z0-9_.()-]+\/overview$/i
  return pattern.test(value) ? value : undefined
}

function decodeDetail(value: unknown, reference: string) {
  const data = playerRecord(value)
  if (data?.schemaVersion !== 1 || data.reference !== reference) throw new Error('Invalid incident detail.')
  if (data.status === 'unavailable') return undefined
  const evidence = playerRecord(data.evidence)
  if (data.status !== 'available' || !evidence || !Array.isArray(evidence.occurrences) ||
    evidence.occurrences.length > MAX_OCCURRENCES || typeof evidence.truncated !== 'boolean') throw new Error('Invalid occurrence evidence.')
  return { occurrences: evidence.occurrences.map(occurrence), truncated: evidence.truncated, azureView: azureView(data.azureView),
    from: typeof data.from === 'string' && Number.isFinite(Date.parse(data.from)) ? new Date(data.from).toISOString() : undefined,
    to: typeof data.to === 'string' && Number.isFinite(Date.parse(data.to)) ? new Date(data.to).toISOString() : undefined }
}

function occurrenceRow(row: ReturnType<typeof occurrence>) {
  const item = element('li', 'admin-occurrence')
  const text = [new Date(row.time).toLocaleString(), `${row.samples} represented request(s)`,
    row.durationMs === undefined ? 'Latency unknown' : `${Math.round(row.durationMs)} ms`]
  item.append(element('strong', '', text[0]), element('p', 'admin-muted', text.slice(1).join(' · ')),
    element('p', 'admin-muted', `Build: ${row.version ?? 'Unknown'}`),
    element('code', '', row.operationId ?? 'Operation ID unavailable'))
  if (row.exception?.commit) {
    const source = element('a', 'admin-azure-link', `Deployed commit ${row.exception.commit.slice(0, 12)}`)
    source.href = `https://github.com/Unschoolers/track-forge/commit/${row.exception.commit}`
    source.target = '_blank'
    source.rel = 'noopener noreferrer'
    item.append(source)
  }
  if (row.exception) {
    const disclosure = element('details', 'admin-exception-details')
    disclosure.append(element('summary', '', 'Exception and stack trace'),
      element('p', '', `${row.exception.errorType}: ${row.exception.message}`),
      element('pre', 'admin-exception-evidence', JSON.stringify(row.exception, undefined, 2)))
    item.append(disclosure)
  } else item.append(element('p', 'admin-muted', 'No correlated exception evidence recorded.'))
  return item
}

function trend(occurrences: ReturnType<typeof occurrence>[]) {
  const days = new Map<string, number>()
  for (const row of occurrences) {
    const day = row.time.slice(0, 10)
    days.set(day, (days.get(day) ?? 0) + 1)
  }
  const list = element('ul', 'admin-player-list')
  for (const [day, count] of [...days].sort(([a], [b]) => a.localeCompare(b))) {
    list.append(element('li', '', `${day} UTC · ${count} returned observations`))
  }
  return list
}

async function copyReport(payload: unknown, status: HTMLElement, current: () => boolean) {
  try {
    await navigator.clipboard.writeText(JSON.stringify(payload, undefined, 2))
    if (current()) status.textContent = 'Bug report copied.'
  } catch {
    if (current()) status.textContent = 'Clipboard unavailable. Select the sanitized evidence above to copy manually.'
  }
}

function renderDetail(root: HTMLElement, data: NonNullable<ReturnType<typeof decodeDetail>>, summary: Record<string, unknown>, current: () => boolean) {
  const state = element('p', 'admin-muted')
  state.setAttribute('role', 'status')
  const list = element('ol', 'admin-occurrence-list')
  list.append(...data.occurrences.map(occurrenceRow))
  root.append(element('h4', '', 'Recent observations'),
    element('p', 'admin-muted', data.truncated ? 'Showing the most recent 50 observations, not the full history.' : 'Returned observations in the selected window. Sampling may omit requests.'),
    element('h4', '', 'Observation trend'), trend(data.occurrences), list,
    element('p', 'admin-muted', 'Operation IDs can be used in Azure for manual investigation. No player or race association is established.'),
    button('Copy bug report', 'admin-incident-copy', () => { void copyReport({ ...summary, from: data.from, to: data.to, occurrences: data.occurrences, truncated: data.truncated }, state, current) }, 'tf-menu-action'), state)
  if (data.azureView) {
    const link = element('a', 'admin-azure-link', 'Open Azure monitoring')
    link.href = data.azureView
    link.target = '_blank'
    link.rel = 'noopener noreferrer'
    root.append(link)
  }
}

export function attachIncidentDetail(details: HTMLDetailsElement, reference: string, request: DetailRequest,
  summary: Record<string, unknown>, isCurrent: () => boolean) {
  const root = element('div', 'admin-incident-occurrences')
  let pending = false
  let loaded = false
  const current = () => isCurrent() && details.isConnected
  const retry = button('Load observations', 'admin-incident-occurrences', () => { void load() }, 'tf-menu-action')
  details.append(retry, root)
  details.addEventListener('toggle', () => { if (details.open) void load() })
  async function load() {
    if (pending || loaded || !current()) return
    pending = true
    retry.disabled = true
    root.textContent = 'Loading recent observations…'
    try {
      const result = decodeDetail(await request({ reference }), reference)
      if (!current()) return
      root.replaceChildren()
      if (!result) { root.textContent = 'Occurrence details unavailable. Retry or refresh the incident list.'; return }
      renderDetail(root, result, summary, current)
      loaded = true
      retry.hidden = true
    } catch {
      if (current()) root.textContent = 'Could not retrieve observations. Refresh the incident list if the reference expired.'
    } finally {
      pending = false
      retry.disabled = false
    }
  }
}
