import { expect, it } from 'vitest'
import { decodeIncidentRow } from '../../src/admin/operations/incidentQuery.js'
import { incidentIsChecked, incidentTrackingId, trackingEvidence, trackingUpdate } from '../../src/admin/operations/incidentTracking.js'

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
  expect(trackingEvidence(group(first))).toEqual({ state: 'active', checked: false })
  expect(trackingEvidence(group(first), record).state).toBe('resolved')
  expect(trackingEvidence(group(after), record)).toMatchObject({ state: 'reopened', recurrence: 'matching-http-symptom' })
  expect(trackingEvidence(group(after, 'ab'.repeat(32)), record)).toMatchObject({ state: 'reopened', recurrence: 'matching-fingerprint' })
})

it('checks only observations through the recorded watermark and reopens on a newer match', () => {
  const record = { state: 'investigating' as const, note: 'Investigating', checkedThrough: deployment,
    revision: 'ab', updatedAt: after }
  expect(incidentIsChecked(group(first), record)).toBe(true)
  expect(trackingEvidence(group(deployment), record)).toMatchObject({ checked: true, note: 'Investigating' })
  expect(trackingEvidence(group(after), record)).toMatchObject({ checked: false, state: 'investigating' })
  expect(incidentIsChecked(group(after, 'ab'.repeat(32)), record)).toBe(false)
})

it('treats legacy resolved records as checked only before their recorded deployment', () => {
  const record = { state: 'resolved' as const, pr: 977, deployedAt: deployment, note: '',
    revision: 'ab', updatedAt: after }
  expect(trackingEvidence(group(first), record)).toMatchObject({ checked: true, state: 'resolved' })
  expect(trackingEvidence(group(after), record)).toMatchObject({ checked: false, state: 'reopened' })
  expect(incidentIsChecked(group(first), { ...record, state: 'monitoring' })).toBe(false)
})

it('ignores client-provided watermarks in ordinary tracking updates', () => {
  const update = trackingUpdate({ state: 'investigating', note: '', checkedThrough: after }, now)
  expect(update).not.toHaveProperty('checkedThrough')
})

it('also recognizes a later resolved deployment when an older check exists', () => {
  const record = { state: 'resolved' as const, pr: 977, deployedAt: deployment, note: '',
    checkedThrough: first, revision: 'ab', updatedAt: after }
  expect(incidentIsChecked(group(deployment), record)).toBe(true)
  expect(incidentIsChecked(group(after), record)).toBe(false)
  expect(incidentIsChecked(group(after), { ...record, checkedThrough: after })).toBe(true)
})
