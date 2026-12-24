import { afterEach, expect, it, vi } from 'vitest'
import { requireAccountNotDeleting } from '../../src/account/accountDeletionStore.js'
import { HttpError } from '../../src/http/http.js'
import { pushDeviceId } from '../../src/notifications/pushDeviceIdentity.js'
import {
  readPushDevice, registerPushDevice, removePushDeviceRevision, unregisterPushDevice,
} from '../../src/notifications/pushDeviceStore.js'

const store = vi.hoisted(() => {
  const documents = new Map<string, Record<string, unknown>>()
  let version = 0
  const write = (id: string, body: Record<string, unknown>) => {
    const row = { ...body, _etag: String(++version) }
    documents.set(id, row)
    return { resource: row }
  }
  return {
    documents,
    container: {
      item: (id: string) => ({
        read: async () => ({ resource: documents.get(id) }),
        replace: async (body: Record<string, unknown>, options: { accessCondition: { condition: string } }) => {
          if (documents.get(id)?._etag !== options.accessCondition.condition) throw { code: 412 }
          return write(id, body)
        },
        delete: async (options: { accessCondition: { condition: string } }) => {
          if (documents.get(id)?._etag !== options.accessCondition.condition) throw { code: 412 }
          documents.delete(id)
        },
      }),
      items: {
        create: async (row: Record<string, unknown> & { id: string }) => {
          if (documents.has(row.id)) throw { code: 409 }
          return write(row.id, row)
        },
        query: () => ({ fetchAll: async () => ({ resources: [] }) }),
      },
    },
  }
})
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: () => store.container }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))

const config = { cosmosEndpoint: 'https://cosmos.example', databaseId: 'test', googleClientId: 'client' }
const token = { token: 'opaque-fcm-token', platform: 'android' as const }
const id = pushDeviceId(token.token)
const now = Date.parse('2026-12-22T12:00:00Z')

afterEach(() => { store.documents.clear(); vi.clearAllMocks() })

it('refreshes one token row but preserves original registration time for the same owner', async () => {
  await registerPushDevice(config, '123', token, now)
  await registerPushDevice(config, '123', token, now + 1000)
  const row = await readPushDevice(config, id)
  expect(row).toMatchObject({ id, userId: '123', registeredAt: now, expiresAt: now + 1000 + 30 * 86_400_000, ttl: 30 * 86400 })
  expect(store.documents.size).toBe(1)
})

it('transfers ownership and prevents an old owner or stale invalid-token cleanup from erasing the new opt-in', async () => {
  await registerPushDevice(config, '123', token, now)
  const old = await readPushDevice(config, id)
  if (!old) throw new Error('Expected registration.')
  await registerPushDevice(config, '456', token, now + 1000)
  await unregisterPushDevice(config, '123', token)
  expect(await removePushDeviceRevision(config, old)).toBe(false)
  expect(await readPushDevice(config, id)).toMatchObject({ userId: '456', registeredAt: now + 1000 })
  await unregisterPushDevice(config, '456', token)
  expect(await readPushDevice(config, id)).toBeUndefined()
})

it('removes registration if account erasure races with the registration write', async () => {
  vi.mocked(requireAccountNotDeleting).mockRejectedValueOnce(new HttpError(410, 'Deleting.'))
  await expect(registerPushDevice(config, '123', token, now)).rejects.toThrow('Deleting.')
  expect(await readPushDevice(config, id)).toBeUndefined()
})
