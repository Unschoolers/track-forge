import { expect, it, vi } from 'vitest'
import { cosmosEmailOtpStore, emailOtpRow } from '../../src/auth/emailOtpStore.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'test', googleClientId: 'test' }
const id = 'a'.repeat(64)
const row = emailOtpRow({ id, nonce: 'b'.repeat(64), digest: 'c'.repeat(64), issuedAt: 1000, expiresAt: 601000, attempts: 0, consumed: false })
function database() {
  let document: (typeof row & { _etag: string }) | null = null
  let revision = 0
  const container = {
    items: { async create(value: typeof row) {
      if (document) throw { statusCode: 409 }
      document = { ...value, _etag: String(++revision) }
    } },
    item(itemId: string, partition: string) {
      expect(itemId).toBe(id)
      expect(partition).toBe(id)
      return {
        async read() {
          if (!document) throw { statusCode: 404 }
          return { resource: { ...document } }
        },
        async replace(value: typeof row, options: { accessCondition: { type: string; condition: string } }) {
          if (!document) throw { statusCode: 404 }
          if (options.accessCondition.type !== 'IfMatch' || options.accessCondition.condition !== document._etag) throw { statusCode: 412 }
          document = { ...value, _etag: String(++revision) }
        },
      }
    },
  }
  vi.mocked(cosmosContainer).mockReturnValue(container as unknown as ReturnType<typeof cosmosContainer>)
  return { store: cosmosEmailOtpStore(config), container, corrupt: () => { document = { ...row, digest: 'invalid', _etag: '1' } } }
}
it('creates only once and replaces only with the current ETag', async () => {
  const { store } = database()
  expect(await store.read(id)).toBeNull()
  expect(await store.write(row, null)).toBe(true)
  expect(await store.write(row, null)).toBe(false)
  const first = await store.read(id)
  if (!first) throw new Error('Missing challenge')
  expect(await store.write({ ...row, consumed: true }, first.etag)).toBe(true)
  expect(await store.write(row, first.etag)).toBe(false)
  expect((await store.read(id))?.consumed).toBe(true)
})
it('fails closed for malformed persisted challenges', async () => {
  const { store, corrupt } = database()
  corrupt()
  await expect(store.read(id)).rejects.toThrow('Invalid stored email challenge')
})
it('propagates unexpected storage failures', async () => {
  const { store, container } = database()
  vi.spyOn(container.items, 'create').mockRejectedValueOnce(new Error('unavailable'))
  await expect(store.write(row, null)).rejects.toThrow('unavailable')
})
