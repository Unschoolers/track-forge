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
