// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createOperationsPanel } from '@/ui/admin/operations/operationsPanel'
import { createIncidentFeed } from '@/ui/admin/operations/incidentFeed'

const now = 1800000000000
const to = new Date(now).toISOString()
const from = new Date(now - 86400000).toISOString()

it('distinguishes a reachable API from unavailable storage and monitoring', async () => {
  const request = vi.fn().mockResolvedValue({ status: 'ok', checkedAt: now })
  const operations = vi.fn(async (route: string) => route === 'operations/health'
    ? { schemaVersion: 1, checkedAt: now, api: { status: 'reachable' },
        cosmos: { status: 'unavailable', checkedAt: now, source: 'players-container-metadata' },
        telemetry: { status: 'unavailable' } }
    : { schemaVersion: 1, window: '24h', status: 'unavailable' })
  const panel = createOperationsPanel(request, () => true, operations)
  await vi.waitFor(() => expect(panel.textContent).toContain('Probe unavailable'))
  expect(panel.textContent).toContain('API reachable')
  expect(panel.textContent).toContain('Monitoring unavailable')
  expect(panel.textContent).toContain('Unknown')
  expect(operations).toHaveBeenCalledWith('incidents/list', { window: '24h' })
})

it('shows sampled estimates, first/last evidence and no inferred root cause', async () => {
  const panel = createIncidentFeed(vi.fn().mockResolvedValue({
    schemaVersion: 1, window: '24h', status: 'available', from, to,
    evidence: { truncated: false, groups: [{
      operation: 'Reward reconciliation', code: 503, observed: 2, estimated: 5,
      firstSeen: from, lastSeen: to, severity: 'attention',
    }] },
  }), () => true)
  await vi.waitFor(() => expect(panel.textContent).toContain('Reward reconciliation'))
  expect(panel.textContent).toContain('2 observed · 5 estimated requests')
  expect(panel.textContent).toContain('root cause and affected players are not established')
})

it('does not claim health when the incident query finds nothing', async () => {
  const panel = createIncidentFeed(vi.fn().mockResolvedValue({
    schemaVersion: 1, window: '24h', status: 'available', from, to,
    evidence: { truncated: false, groups: [] },
  }), () => true)
  await vi.waitFor(() => expect(panel.textContent).toContain('No matching failures observed'))
  expect(panel.textContent).toContain('does not establish service health')
})

it('switches observation windows in one tap without showing stale results', async () => {
  const request = vi.fn()
    .mockResolvedValueOnce({ schemaVersion: 1, window: '24h', status: 'available', from, to,
      evidence: { truncated: false, groups: [{ operation: 'Reward reconciliation', code: 503,
        observed: 2, estimated: 2, firstSeen: from, lastSeen: to, severity: 'attention' }] } })
    .mockResolvedValueOnce({ schemaVersion: 1, window: '7d', status: 'unavailable' })
  const panel = createIncidentFeed(request, () => true)
  await vi.waitFor(() => expect(panel.textContent).toContain('1 failure group observed'))
  const control = panel.querySelector<HTMLButtonElement>('[data-action="admin-incidents-7d"]')
  expect(control?.textContent).toBe('7 days')
  expect(control?.getAttribute('aria-pressed')).toBe('false')
  control?.click()
  await vi.waitFor(() => expect(panel.textContent).toContain('Monitoring unavailable'))
  expect(control?.getAttribute('aria-pressed')).toBe('true')
  expect(request).toHaveBeenLastCalledWith({ window: '7d' })
  expect(panel.textContent).not.toContain('Reward reconciliation')
})

it('uses plain language for throttling and leaves evidence in a native disclosure', async () => {
  const panel = createIncidentFeed(vi.fn().mockResolvedValue({
    schemaVersion: 1, window: '24h', status: 'available', from, to,
    evidence: { truncated: true, groups: [{ operation: 'Career finish', code: 429, observed: 1,
      estimated: 1, firstSeen: from, lastSeen: to, severity: 'attention' }] },
  }), () => true)
  await vi.waitFor(() => expect(panel.textContent).toContain('Request throttled'))
  expect(panel.textContent).toContain('HTTP 429')
  expect(panel.textContent).toContain('more results exist')
  expect(panel.querySelector('details')?.open).toBe(false)
  expect(panel.querySelector('summary')?.textContent).toBe('Investigate')
})

it('leads with operational impact and keeps raw evidence behind investigation', async () => {
  const request = vi.fn().mockResolvedValue({ status: 'ok', checkedAt: now })
  const operations = vi.fn(async (route: string) => route === 'operations/health'
    ? { schemaVersion: 1, checkedAt: now, api: { status: 'reachable' },
        cosmos: { status: 'healthy', checkedAt: now, source: 'players-container-metadata' },
        telemetry: { status: 'unavailable' } }
    : { schemaVersion: 1, window: '24h', status: 'available', from, to,
        evidence: { truncated: true, groups: [{ operation: 'Reward reconciliation', code: 503,
          observed: 2, estimated: 5, firstSeen: from, lastSeen: to, severity: 'attention' }] } })
  const panel = createOperationsPanel(request, () => true, operations)
  const status = panel.querySelector('.admin-production-status')
  await vi.waitFor(() => expect(status?.textContent).toContain('Needs attention'))
  expect(panel.firstElementChild).toBe(status)
  expect(status?.textContent).toContain('Failed requests')
  expect(status?.textContent).toContain('5')
  expect(status?.textContent).toContain('Bounded snapshot only')
  expect(status?.textContent).toContain('Affected players')
  expect(status?.textContent).toContain('Not established')
  const incident = panel.querySelector('.admin-operations-group')
  expect(incident?.querySelector('h3')?.textContent).toBe('Reward processing')
  expect(incident?.querySelector('details')?.open).toBe(false)
  expect(incident?.querySelector('details')?.textContent).toContain('HTTP 503')
  expect(incident?.querySelector('summary')?.textContent).toBe('Investigate')
  expect(panel.querySelector<HTMLDetailsElement>('.admin-operations-diagnostics')?.open).toBe(false)
})

it('does not turn missing telemetry into zero failed requests', async () => {
  const request = vi.fn().mockResolvedValue({ status: 'ok', checkedAt: now })
  const operations = vi.fn(async (route: string) => route === 'operations/health'
    ? { schemaVersion: 1, checkedAt: now, api: { status: 'reachable' },
        cosmos: { status: 'healthy', checkedAt: now, source: 'players-container-metadata' },
        telemetry: { status: 'unavailable' } }
    : { schemaVersion: 1, window: '24h', status: 'unavailable', reason: 'monitoring-not-configured' })
  const panel = createOperationsPanel(request, () => true, operations)
  const status = panel.querySelector('.admin-production-status')
  await vi.waitFor(() => expect(status?.textContent).toContain('Limited visibility'))
  expect(status?.textContent).toContain('No current estimate')
  expect(panel.textContent).toContain('Connect production monitoring')
})

it('filters incident groups without changing the overall production estimate and loads sanitized detail on demand', async () => {
  const reference = '12345678-1234-1234-1234-123456789abc'
  const operationId = 'ab'.repeat(16)
  const group = { operation: 'Reward reconciliation', code: 503, observed: 2, estimated: 5, reference,
    stage: 'entitlements', reason: 'service-error', classification: 'degraded',
    firstSeen: from, lastSeen: to, severity: 'attention' }
  const request = vi.fn(async (body: Record<string, unknown>) => ({
    schemaVersion: 1, window: '24h', status: 'available', from, to,
    evidence: { truncated: false, groups: body.service === 'career' ? [] : [group],
      matchingGroups: body.service === 'career' ? 0 : 1, summary: { groups: 1, estimated: 5 } },
  }))
  const detail = vi.fn().mockResolvedValue({ schemaVersion: 1, reference, status: 'available',
    evidence: { truncated: false, occurrences: [{ time: to, samples: 2, operationId, version: '2.1.0', durationMs: 12 }] } })
  const summary = vi.fn()
  const panel = createIncidentFeed(request, () => true, summary, detail)
  document.body.append(panel)
  try {
    await vi.waitFor(() => expect(panel.textContent).toContain('Reward processing'))
    expect(detail).not.toHaveBeenCalled()
    const disclosure = panel.querySelector<HTMLDetailsElement>('details')
    if (!disclosure) throw new Error('Missing investigation disclosure.')
    disclosure.open = true
    disclosure.querySelector<HTMLButtonElement>('[data-action="admin-incident-occurrences"]')?.click()
    await vi.waitFor(() => expect(panel.textContent).toContain(operationId))
    expect(detail).toHaveBeenCalledWith({ reference })
    expect(panel.textContent).toContain('Build: 2.1.0')
    expect(panel.textContent).toContain('No player or race association is established.')
    const filter = panel.querySelector<HTMLSelectElement>('select')
    if (!filter) throw new Error('Missing service filter.')
    filter.value = 'career'
    filter.dispatchEvent(new Event('change'))
    await vi.waitFor(() => expect(panel.textContent).toContain('No matching failures observed'))
    expect(summary).toHaveBeenLastCalledWith(expect.objectContaining({ groups: 1, estimated: 5 }))
    expect(panel.textContent).not.toContain(operationId)
  } finally { panel.remove() }
})

it('includes correlated exception frames and causes in the copyable bug report', async () => {
  const reference = '12345678-1234-1234-1234-123456789abc'
  const operationId = 'ab'.repeat(16)
  const group = { operation: 'Career authorization', code: 500, observed: 1, estimated: 1, reference,
    firstSeen: from, lastSeen: to, severity: 'attention' }
  const exception = { errorType: 'TypeError', message: 'page.resources is not iterable',
    stack: ['apps/api/src/progression/driverRaceRoutes.js:42:5'], status: 400,
    causes: [{ errorType: 'Error', message: 'Unrecognized exception message omitted.', stack: [] }],
    requestBody: 'private request' }
  const feed = vi.fn().mockResolvedValue({ schemaVersion: 1, window: '24h', status: 'available', from, to,
    evidence: { truncated: false, groups: [group] } })
  const detail = vi.fn().mockResolvedValue({ schemaVersion: 1, reference, status: 'available', from, to,
    evidence: { truncated: false, occurrences: [{ time: to, samples: 1, operationId, exception }] } })
  const panel = createIncidentFeed(feed, () => true, undefined, detail)
  document.body.append(panel)
  const writeText = vi.fn().mockResolvedValue(undefined)
  const previous = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  try {
    await vi.waitFor(() => expect(panel.textContent).toContain('Career authorization'))
    panel.querySelector<HTMLButtonElement>('[data-action="admin-incident-occurrences"]')?.click()
    await vi.waitFor(() => expect(panel.textContent).toContain('driverRaceRoutes.js:42:5'))
    panel.querySelector<HTMLButtonElement>('[data-action="admin-incident-copy"]')?.click()
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1))
    const payload = JSON.parse(String(writeText.mock.calls[0]?.[0]))
    expect(payload.occurrences[0]).toMatchObject({ operationId, exception: { errorType: 'TypeError',
      stack: ['apps/api/src/progression/driverRaceRoutes.js:42:5'], causes: [{ errorType: 'Error' }] } })
    expect(JSON.stringify(payload)).not.toContain('private request')
  } finally {
    panel.remove()
    if (previous) Object.defineProperty(navigator, 'clipboard', previous)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})
