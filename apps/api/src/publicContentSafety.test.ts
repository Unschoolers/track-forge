import type { Container } from '@azure/cosmos'
import { expect, it, vi } from 'vitest'
import { cosmosContainer } from './cloudCosmos.js'
import { cosmosPublicContentSafety, creatorSafetyKey } from './publicContentSafety.js'

vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
type Row = { id: string; userId: string; _etag?: string }
type Operation = { operationType: 'Create' | 'Replace'; ifMatch?: string; resourceBody: Row }

function setup() {
  const rows = new Map<string, Row>()
  const key = (id: string, pk: string) => JSON.stringify([id, pk])
  let version = 0
  function write(row: Row) { rows.set(key(row.id, row.userId), { ...row, _etag: String(++version) }) }
  const container = {
    item: (id: string, pk: string) => ({
      read: async () => ({ resource: structuredClone(rows.get(key(id, pk))) }),
      replace: async (row: Row, option: { accessCondition: { condition: string } }) => {
        if (rows.get(key(id, pk))?._etag !== option.accessCondition.condition) throw { statusCode: 412 }
        write(row)
      },
      delete: async () => { rows.delete(key(id, pk)) },
    }),
    items: {
      create: async (row: Row) => {
        if (rows.has(key(row.id, row.userId))) throw { statusCode: 409 }
        write(row)
      },
      batch: async (operations: Operation[], pk: string) => {
        for (const { operationType, resourceBody, ifMatch } of operations) {
          if (resourceBody.userId !== pk) throw new Error('Mixed partitions')
          const existing = rows.get(key(resourceBody.id, pk))
          if (operationType === 'Create' && existing) return { result: [{ statusCode: 409 }, { statusCode: 424 }] }
          if (operationType === 'Replace' && existing?._etag !== ifMatch) return { result: [{ statusCode: 424 }, { statusCode: 412 }] }
        }
        for (const { resourceBody } of operations) write(resourceBody)
        return { result: [{ statusCode: 201 }, { statusCode: 200 }] }
      },
    },
  } as unknown as Container
  vi.mocked(cosmosContainer).mockReturnValue(container)
  return { api: cosmosPublicContentSafety(config), rows }
}

it('deduplicates concurrent reports and enforces a per-account daily quota atomically', async () => {
  const { api, rows } = setup()
  const report = { kind: 'track' as const, reason: 'spam' as const, revision: 'c'.repeat(64) }
  const track = (index: number) => index.toString(16).padStart(64, '0')
  const send = (owner: string, index: number, now = 0) => api.report(owner, track(index), creatorSafetyKey('345'), report, now)
  await Promise.all([send('123', 0), send('123', 0)])
  expect(rows.size).toBe(2)
  for (let index = 1; index < 20; index++) await send('123', index)
  await expect(send('123', 20)).rejects.toMatchObject({ status: 429 })
  await expect(send('123', 0)).resolves.toBeUndefined()
  await expect(send('456', 20)).resolves.toBeUndefined()
  await expect(send('123', 20, 86_400_000)).resolves.toBeUndefined()
})

it('updates blocks by stable identity, preserves other users, and supports operator reversal', async () => {
  const { api } = setup()
  const key = creatorSafetyKey('345')
  await api.setBlock('123', { key, name: 'Original' })
  await api.setBlock('123', { key, name: 'Renamed' })
  await expect(api.blocked('123')).resolves.toEqual([{ key, name: 'Renamed' }])
  await expect(api.blocked('456')).resolves.toEqual([])
  await api.setBlock('123', key)
  await expect(api.blocked('123')).resolves.toEqual([])
  await api.suspend(key)
  await api.suspend(key)
  await expect(api.suspended(key)).resolves.toBe(true)
  await api.unsuspend(key)
  await expect(api.suspended(key)).resolves.toBe(false)
})
