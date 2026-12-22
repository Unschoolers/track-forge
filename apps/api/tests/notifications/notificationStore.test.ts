import { afterEach, expect, it, vi } from 'vitest'
import { manualNotificationJob, type NotificationJob } from '../../src/notifications/notificationModel.js'
import {
  cancelNotificationJob, createNotificationJob, readNotificationJob, replaceNotificationJob,
} from '../../src/notifications/notificationStore.js'

const store = vi.hoisted(() => {
  let revision = 0
  const rows = new Map<string, Record<string, unknown>>()
  const commit = (id: string, value: Record<string, unknown>) => {
    const resource = { ...value, _etag: String(++revision) }
    rows.set(id, resource)
    return { resource }
  }
  return {
    rows,
    container: {
      item: (id: string) => ({
        read: async () => ({ resource: rows.get(id) }),
        replace: async (value: Record<string, unknown>, options: { accessCondition: { condition: string } }) => {
          if (rows.get(id)?._etag !== options.accessCondition.condition) throw { code: 412 }
          return commit(id, value)
        },
      }),
      items: {
        create: async (job: Record<string, unknown> & { id: string }) => {
          if (rows.has(job.id)) throw { code: 409 }
          return commit(job.id, job)
        },
        query: () => ({ fetchAll: async () => ({
          resources: [...rows.values()].filter(row => row.status === 'pending' || row.status === 'processing'),
        }) }),
      },
    },
  }
})
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => store.container }))

const now = Date.parse('2026-12-22T12:00:00Z')
const config = { cosmosEndpoint: 'https://example.test', databaseId: 'test', googleClientId: 'client' }
function job(): NotificationJob {
  return manualNotificationJob({ action: 'schedule', id: 'manual-id', title: 'Cup', body: 'Start racing!', scheduledAt: now }, now)
}

async function persisted(id: string) {
  const row = await readNotificationJob(config, id)
  if (!row) throw new Error('Expected persisted notification.')
  return row
}

afterEach(() => store.rows.clear())

it('idempotently preserves a manual announcement identity and detects a conflicting retry', async () => {
  const row = job()
  await createNotificationJob(config, row)
  await createNotificationJob(config, row)
  expect(store.rows.size).toBe(1)
  await expect(createNotificationJob(config, { ...row, body: 'Different message' })).rejects.toThrow('already belongs')
})

it('cancels pending manual jobs without allowing retransmission on an ambiguous retry', async () => {
  const row = job()
  await createNotificationJob(config, row)
  await cancelNotificationJob(config, row.externalId, now)
  await cancelNotificationJob(config, row.externalId, now)
  await createNotificationJob(config, row)
  expect((await persisted(row.id)).status).toBe('cancelled')
})

it('rejects a racing job claim and prevents cancellation after dispatch acquired the lease', async () => {
  const row = job()
  await createNotificationJob(config, row)
  const before = await persisted(row.id)
  const claimed = await replaceNotificationJob(config, { ...before, status: 'processing' }, now)
  expect(claimed?.status).toBe('processing')
  expect(await replaceNotificationJob(config, { ...before, status: 'cancelled' }, now)).toBeUndefined()
  await expect(cancelNotificationJob(config, row.externalId, now)).rejects.toThrow('Only pending')
})
