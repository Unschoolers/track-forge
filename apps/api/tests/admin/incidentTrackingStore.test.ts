import { beforeEach, expect, it, vi } from 'vitest'
import { cosmosIncidentTracking } from '../../src/admin/operations/incidentTrackingStore.js'
import { incidentTrackingId } from '../../src/admin/operations/incidentTracking.js'
import { decodeIncidentRow } from '../../src/admin/operations/incidentQuery.js'

const database = vi.hoisted(() => {
  const rows = new Map<string, Record<string, unknown>>()
  let version = 0
  const container = {
    item(id: string) {
      return {
        async read() { return { resource: rows.get(id) } },
        async replace(row: Record<string, unknown>, options: { accessCondition: { condition: string } }) {
          if (rows.get(id)?._etag !== options.accessCondition.condition) throw new Error('Stale etag')
          rows.set(id, { ...row, _etag: String(++version) })
        },
      }
    },
    items: {
      async create(row: Record<string, unknown>) {
        rows.set(String(row.id), { ...row, _etag: String(++version) })
      },
      query(_query: unknown, options: { partitionKey: string }) {
        expect(options.partitionKey).toBe('admin-incident-tracking')
        return { async fetchAll() { return { resources: [...rows.values()] } } }
      },
    },
  }
  return { rows, container }
})

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => database.container }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))

const first = '2020-12-15T20:00:00.000Z'
const later = '2020-12-15T21:00:00.000Z'
const group = decodeIncidentRow(['/api/trackforge/admin/review', 503, 1, 1, first, later, 'unknown', 'unknown', ''])

beforeEach(() => database.rows.clear())

it('preserves and never decreases the checked watermark on conditional saves', async () => {
  const store = cosmosIncidentTracking()
  const initial = await store.save(group, { state: 'investigating', note: '', checkedThrough: later }, undefined)
  const updated = await store.save(group, { state: 'investigating', note: 'Updated' }, initial.revision)
  expect(updated.checkedThrough).toBe(later)
  const staleCheck = await store.save(group, { state: 'investigating', note: 'Updated', checkedThrough: first }, updated.revision)
  expect(staleCheck.checkedThrough).toBe(later)
  expect((await store.read(group))?.checkedThrough).toBe(later)
  await expect(store.save(group, { state: 'investigating', note: '' }, initial.revision)).rejects.toThrow('changed')
})

it('reads only matching partition records and validates stored watermarks', async () => {
  const store = cosmosIncidentTracking()
  const saved = await store.save(group, { state: 'investigating', note: '', checkedThrough: later }, undefined)
  const records = await store.readMany?.([group, group])
  expect(records?.get(incidentTrackingId(group))).toEqual(saved)
  const row = database.rows.get(incidentTrackingId(group))
  if (!row) throw new Error('Missing test record')
  row.checkedThrough = 'invalid'
  await expect(store.readMany?.([group])).rejects.toThrow('Invalid incident tracking record')
  await expect(store.read(group)).rejects.toThrow('Invalid incident tracking record')
})
