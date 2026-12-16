import { expect, it } from 'vitest'
import { decodeIncidentRow } from '../../src/admin/operations/incidentQuery.js'
import { incidentTrackingId, trackingEvidence, trackingUpdate } from '../../src/admin/operations/incidentTracking.js'

const first = '2026-12-15T20:00:00Z'
const deployment = '2026-12-15T21:00:00Z'
const after = '2026-12-15T22:00:00Z'
const now = Date.parse(after)
const group = (last: string, fingerprint?: string) => decodeIncidentRow([
  '/api/trackforge/admin/review', 503, 1, 1, first, last, 'unknown', 'unknown', fingerprint,
])

it('keys tracking by the failure signature, not the snapshot time or count', () => {
  expect(incidentTrackingId(group(first))).toBe(incidentTrackingId(group(after)))
  expect(incidentTrackingId(group(first, 'ab'.repeat(32)))).not.toBe(incidentTrackingId(group(first, 'cd'.repeat(32))))
})

it('requires fix references and past deployment time when claiming monitoring or resolution', () => {
  expect(() => trackingUpdate({ state: 'resolved', note: '' }, now)).toThrow()
  expect(() => trackingUpdate({ state: 'monitoring', pr: 977, deployedAt: '2099-01-01', note: '' }, now)).toThrow()
  expect(trackingUpdate({ state: 'investigating', note: ' investigate ' }, now)).toMatchObject({ note: 'investigate' })
})

it('flags an observed recurrence without claiming silence proves resolution', () => {
  const update = trackingUpdate({ state: 'resolved', pr: 977, deployedAt: deployment, note: 'Smoke tested' }, now)
  const record = { ...update, revision: 'ab', updatedAt: after }
  expect(trackingEvidence(group(first))).toEqual({ state: 'active' })
  expect(trackingEvidence(group(first), record).state).toBe('resolved')
  expect(trackingEvidence(group(after), record)).toMatchObject({ state: 'reopened', recurrence: 'matching-http-symptom' })
  expect(trackingEvidence(group(after, 'ab'.repeat(32)), record)).toMatchObject({ state: 'reopened', recurrence: 'matching-fingerprint' })
})
