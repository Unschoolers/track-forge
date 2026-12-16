import { adminStatus } from '../adminComponents'
import { button, createUiSurface, element } from '@/ui/dom'
import './operations.css'

const WINDOWS = ['24h', '7d', '30d'] as const
type Window = typeof WINDOWS[number]
const MAX_GROUPS = 25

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
  if (data.status === 'unavailable') return { status: 'unavailable' as const }
  if (data.status !== 'available') throw new Error('Invalid incident status.')
  const evidence = record(data.evidence)
  if (!Array.isArray(evidence.groups) || evidence.groups.length > MAX_GROUPS || typeof evidence.truncated !== 'boolean') {
    throw new Error('Invalid incident evidence.')
  }
  return { status: 'available' as const, groups: evidence.groups.map(decodeGroup), truncated: evidence.truncated,
    from: date(data.from), to: date(data.to) }
}

function incidentRow(row: ReturnType<typeof decodeGroup>) {
  const item = createUiSurface('article', 'admin-operations-group', 'dense')
  item.append(element('strong', '', row.operation), adminStatus(`HTTP ${row.code} · Observed failure`, 'attention'),
    element('p', '', `${row.observed} observed · ${row.estimated} estimated requests`),
    element('p', 'admin-muted', `Last observed ${row.lastSeen}`))
  const details = element('details')
  details.append(element('summary', '', 'Observation details'), element('p', 'admin-muted', `First observed ${row.firstSeen}`),
    element('p', 'admin-muted', 'HTTP symptom only. Failure stage, root cause and affected players are not established.'))
  item.append(details)
  return item
}

export function createIncidentFeed(request: (body: Record<string, unknown>) => Promise<unknown>, isCurrent: () => boolean) {
  const panel = createUiSurface('section', 'admin-case admin-operations-incidents', 'dense')
  const filter = element('div', 'admin-operations-filters')
  const label = element('label', '', 'Observation window')
  const select = element('select')
  for (const window of WINDOWS) select.append(element('option', '', window))
  label.append(select)
  const state = element('p', 'admin-muted', 'Loading observations…')
  state.setAttribute('role', 'status')
  const rows = element('div')
  let pending = false
  const apply = button('Apply', 'admin-incidents-apply', () => { void load() }, 'tf-menu-action')
  filter.append(label, apply)
  panel.append(element('h2', '', 'Incident feed'), filter, state, rows)
  async function load() {
    if (pending || !isCurrent()) return
    const window = WINDOWS.find(value => value === select.value)
    if (!window) return
    pending = true
    apply.disabled = true
    select.disabled = true
    state.textContent = 'Loading observations…'
    rows.replaceChildren()
    try {
      const data = decodeFeed(await request({ window }), window)
      if (!isCurrent()) return
      if (data.status === 'unavailable') {
        state.textContent = 'Monitoring unavailable. No incident conclusion can be drawn.'
        return
      }
      state.textContent = data.groups.length
        ? `Observed ${data.from} – ${data.to}. ${data.truncated ? 'Showing the 25 most recent groups.' : 'All matching groups shown.'}`
        : `No matching failures observed ${data.from} – ${data.to}. This does not establish service health.`
      rows.replaceChildren(...data.groups.map(incidentRow))
    } catch {
      if (isCurrent()) state.textContent = 'Incident observations unavailable. No incident conclusion can be drawn.'
    } finally {
      pending = false
      apply.disabled = false
      select.disabled = false
    }
  }
  void load()
  return panel
}
