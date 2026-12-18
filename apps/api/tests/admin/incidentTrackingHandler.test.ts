import { HttpRequest, InvocationContext } from '@azure/functions'
import { expect, it, vi } from 'vitest'
import { createIncidentTrackingHandler } from '../../src/admin/operations/incidentTrackingHandler.js'
import { createIncidentSnapshots, monitoringOwner } from '../../src/admin/operations/incidentSnapshots.js'
import { decodeIncidentRow } from '../../src/admin/operations/incidentQuery.js'
import type { IncidentTracking } from '../../src/admin/operations/incidentTracking.js'
import type { IncidentTrackingStore } from '../../src/admin/operations/incidentTrackingStore.js'

vi.mock('../../src/admin/adminIdentity.js', () => ({
  ADMIN_ORIGIN: 'https://admin.example',
  authorizeModerator: async () => undefined,
}))

const first = '2020-12-15T20:00:00Z'
const last = '2020-12-15T21:00:00Z'
const group = decodeIncidentRow(['/api/trackforge/admin/review', 503, 1, 1, first, last, 'unknown', 'unknown', ''])
const owner = monitoringOwner('Bearer test')
const filters = { window: '24h', service: 'all', severity: 'all' } as const

async function setup(previous?: IncidentTracking) {
  const snapshots = createIncidentSnapshots()
  const page = await snapshots.save(owner, filters, { from: first, to: last }, [group], false)
  const reference = page.groups[0]?.reference
  const save = vi.fn(async (_group, update, revision) => {
    expect(revision).toBe(previous?.revision)
    return { ...update, revision: 'new', updatedAt: last }
  })
  const store: IncidentTrackingStore = { read: async () => previous, save }
  const handler = createIncidentTrackingHandler(snapshots, store)
  function send(body: Record<string, unknown>, authorization = 'Bearer test') {
    const request = new HttpRequest({ url: 'https://api.example/incidents/tracking', method: 'POST',
      headers: { origin: 'https://admin.example', authorization }, body: { string: JSON.stringify(body) } })
    return handler(request, new InvocationContext())
  }
  return { reference, save, send }
}

it('checks the server-observed timestamp and preserves existing tracking fields', async () => {
  const previous = { state: 'monitoring' as const, pr: 42, deployedAt: first, note: 'Fix deployed',
    revision: 'old', updatedAt: first }
  const { reference, save, send } = await setup(previous)
  const result = await send({ action: 'check', reference })
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ tracking: { checked: true, state: 'reopened', note: 'Fix deployed' } })
  expect(save).toHaveBeenCalledWith(expect.objectContaining(group), expect.objectContaining({
    state: 'monitoring', pr: 42, deployedAt: new Date(first).toISOString(), note: 'Fix deployed',
    checkedThrough: new Date(last).toISOString(),
  }), 'old')
})

it('creates a minimal record and rejects caller-provided timestamps or another session', async () => {
  const { reference, save, send } = await setup()
  expect((await send({ action: 'check', reference, checkedThrough: first })).status).toBe(400)
  expect((await send({ action: 'check', reference }, 'Bearer other')).status).toBe(409)
  expect(save).not.toHaveBeenCalled()
  expect((await send({ action: 'check', reference })).jsonBody).toMatchObject({ tracking: { checked: true } })
  expect(save).toHaveBeenCalledWith(expect.objectContaining(group), { state: 'investigating', note: '', checkedThrough: new Date(last).toISOString() }, undefined)
})
