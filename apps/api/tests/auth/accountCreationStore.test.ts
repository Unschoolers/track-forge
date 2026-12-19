import { expect, it, vi } from 'vitest'
import { accountCreationRateStore } from '../../src/auth/accountCreationStore.js'
import { admitAccountCreation } from '../../src/auth/accountCreationPolicy.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))

const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
const DAY = 24 * 60 * 60_000
const MONTH = 30 * DAY
const limits = [{ windowMs: DAY, maximum: 3 }, { windowMs: MONTH, maximum: 5 }]
const key = 'a'.repeat(64)
const operation = (index: number) => index.toString(16).padStart(64, '0')

interface Row {
  id: string
  kind: string
  points: number
  startedAt: number
  expiresAt: number
  operations: string[]
  ttl: number
}
function database() {
  const rows = new Map<string, Row & { _etag: string; expires: number }>()
  let revision = 0
  let clock = 0
  function current(id: string) {
    const row = rows.get(id)
    if (row && row.expires <= clock) { rows.delete(id); return undefined }
    return row
  }
  function save(row: Row) {
    rows.set(row.id, structuredClone({ ...row, _etag: String(++revision), expires: clock + row.ttl * 1000 }))
  }
  const container = {
    items: {
      async create(row: Row) {
        if (current(row.id)) throw { statusCode: 409 }
        save(row)
      },
    },
    item(id: string, partition: string) {
      expect(partition).toBe(id)
      return {
        async read() {
          const row = current(id)
          if (!row) throw { statusCode: 404 }
          return { resource: structuredClone(row) }
        },
        async replace(row: Row, options: { accessCondition: { type: string; condition: string } }) {
          if (options.accessCondition.type !== 'IfMatch' || current(id)?._etag !== options.accessCondition.condition)
            throw { statusCode: 412 }
          save(row)
        },
      }
    },
  }
  vi.mocked(cosmosContainer).mockReturnValue(container as unknown as ReturnType<typeof cosmosContainer>)
  return { store: accountCreationRateStore(config), rows, advance: (time: number) => { clock = time }, container }
}

it('enforces fixed daily and monthly windows anchored at first admission', async () => {
  const { store, advance } = database()
  for (let i = 0; i < 3; i++) {
    advance(i)
    expect(await store.consume(key, limits, i, operation(i))).toBe(true)
  }
  expect(await store.consume(key, limits, 3, operation(3))).toBe(false)
  advance(DAY)
  expect(await store.consume(key, limits, DAY, operation(3))).toBe(true)
  expect(await store.consume(key, limits, DAY + 1, operation(4))).toBe(true)
  expect(await store.consume(key, limits, DAY + 2, operation(5))).toBe(false)
  advance(MONTH)
  expect(await store.consume(key, limits, MONTH, operation(5))).toBe(true)
})

it('serializes competing creations and replacements without exceeding the limit', async () => {
  const { store } = database()
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => store.consume(key, limits, 0, operation(i))))
  expect(results.filter(Boolean)).toHaveLength(3)
})

it('charges an operation once across concurrent and later retries', async () => {
  const { store, rows } = database()
  const results = await Promise.all(Array.from({ length: 12 }, () => store.consume(key, limits, 0, operation(1))))
  expect(results.every(Boolean)).toBe(true)
  expect(await store.consume(key, limits, 1, operation(1))).toBe(true)
  expect([...rows.values()][0]?.operations).toEqual([operation(1)])
  expect(await store.consume(key, limits, 1, operation(2))).toBe(true)
  expect(await store.consume(key, limits, 1, operation(3))).toBe(true)
  expect(await store.consume(key, limits, 1, operation(4))).toBe(false)
})

it('expires unused rows and allows an operation again after the longest window', async () => {
  const { store, rows, advance } = database()
  expect(await store.consume(key, limits, 0, operation(1))).toBe(true)
  expect([...rows.values()].find(row => row.ttl === MONTH / 1000)).toBeDefined()
  advance(MONTH)
  expect(await store.consume(key, limits, MONTH, operation(1))).toBe(true)
  expect([...rows.values()][0]?.operations).toEqual([operation(1)])
  expect([...rows.values()].find(row => row.startedAt === MONTH)).toBeDefined()
})

it('keeps keys independent and rejects backwards clocks without opening capacity', async () => {
  const { store, advance } = database()
  advance(10)
  expect(await store.consume(key, limits, 10, operation(1))).toBe(true)
  expect(await store.consume(key, limits, 9, operation(2))).toBe(false)
  expect(await store.consume('b'.repeat(64), limits, 10, operation(2))).toBe(true)
})

it('fails closed for invalid inputs, corrupted rows, and storage failures', async () => {
  const { store, rows, container } = database()
  await expect(store.consume('raw-address', limits, 0, operation(1))).rejects.toThrow('Invalid')
  await expect(store.consume(key, limits, 0, 'raw-id')).rejects.toThrow('Invalid')
  await expect(store.consume(key, [], 0, operation(1))).rejects.toThrow('Invalid')
  await expect(store.consume(key, [{ windowMs: MONTH + 1, maximum: 1 }], 0, operation(1))).rejects.toThrow('Invalid')
  await expect(store.consume(key, limits, -1, operation(1))).rejects.toThrow('Invalid')
  await store.consume(key, limits, 0, operation(1))
  const row = [...rows.values()][0]
  if (!row) throw new Error('Missing row')
  row.operations = ['invalid']
  await expect(store.consume(key, limits, 1, operation(2))).rejects.toThrow('Invalid stored')
  container.item = () => { throw new Error('Storage unavailable') }
  await expect(store.consume(key, limits, 1, operation(2))).rejects.toThrow('Storage unavailable')
})

it('denies 497 of 500 first-time owner reservations from the same installation across providers', async () => {
  const { store } = database()
  const scope = { network: 'ipv4:192:0:2:4', installation: 'b'.repeat(32) }
  const secret = 'a'.repeat(64)
  let admitted = 0
  for (let index = 0; index < 500; index++) {
    try {
      await admitAccountCreation(store, scope, `${index % 2 ? 'google' : 'guest'}:${index}`, secret, { now: 0 })
      admitted++
    } catch (error) {
      expect(error).toMatchObject({ status: 429 })
    }
  }
  expect(admitted).toBe(3)
})

it('keeps consumed quota when an admin lowers or raises the maximum', async () => {
  const { store, rows } = database()
  const three = [{ windowMs: DAY, maximum: 3 }]
  const two = [{ windowMs: DAY, maximum: 2 }]
  const four = [{ windowMs: DAY, maximum: 4 }]
  for (let index = 0; index < 3; index++) expect(await store.consume(key, three, index, operation(index))).toBe(true)
  expect(await store.consume(key, two, 3, operation(4))).toBe(false)
  expect(await store.consume(key, four, 3, operation(4))).toBe(true)
  expect(await store.consume(key, four, 3, operation(5))).toBe(false)
  expect(rows.size).toBe(1)
})
