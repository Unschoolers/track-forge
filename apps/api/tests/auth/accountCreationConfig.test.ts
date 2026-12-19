import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { DEFAULT_ACCOUNT_CREATION_RULES } from '../../../../src/domain/progression/accountCreationRules.js'
import { accountCreationSettings, freshAccountCreationSettings, updateAccountCreationSettings } from '../../src/auth/accountCreationConfig.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))

interface Row {
  id: string
  kind: string
  ttl: number
  revision: number
  rules: typeof DEFAULT_ACCOUNT_CREATION_RULES
  _etag: string
}
let instance = 0
function database() {
  const config = { cosmosEndpoint: `https://test-${++instance}.example/`, databaseId: 'trackforge-prod', googleClientId: 'test' }
  let row: Row | undefined
  let version = 0
  const read = vi.fn(async () => ({ resource: row ? structuredClone(row) : undefined }))
  const metadata = vi.fn(async () => ({ resource: { id: 'sessions' } }))
  const container = {
    read: metadata,
    items: {
      async create(value: Omit<Row, '_etag'>) {
        if (row) throw { statusCode: 409 }
        row = { ...structuredClone(value), _etag: String(++version) }
      },
    },
    item(id: string, partition: string) {
      expect(id).toBe('account-creation-policy-v1')
      expect(partition).toBe(id)
      return {
        read,
        async replace(value: Omit<Row, '_etag'>, options: { accessCondition: { type: string; condition: string } }) {
          if (!row || options.accessCondition.type !== 'IfMatch' || options.accessCondition.condition !== row._etag)
            throw { statusCode: 412 }
          row = { ...structuredClone(value), _etag: String(++version) }
        },
      }
    },
  }
  vi.mocked(cosmosContainer).mockReturnValue(container as unknown as ReturnType<typeof cosmosContainer>)
  return { config, read, metadata, getRow: () => row, setRow: (value: Row) => { row = value } }
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0) })
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks() })

it('uses defaults only after confirming the container exists', async () => {
  const { config, metadata } = database()
  expect(await freshAccountCreationSettings(config)).toEqual({ revision: 0, rules: DEFAULT_ACCOUNT_CREATION_RULES })
  expect(metadata).toHaveBeenCalledOnce()
  const unavailable = database()
  unavailable.metadata.mockRejectedValueOnce({ statusCode: 404 })
  await expect(freshAccountCreationSettings(unavailable.config)).rejects.toMatchObject({ statusCode: 404 })
})

it('caches reads for thirty seconds and never serves expired data after an outage', async () => {
  const { config, read } = database()
  const first = await accountCreationSettings(config)
  expect(first.revision).toBe(0)
  vi.setSystemTime(29_999)
  expect(await accountCreationSettings(config)).toEqual(first)
  expect(read).toHaveBeenCalledOnce()
  vi.setSystemTime(30_000)
  read.mockRejectedValueOnce({ statusCode: 403 })
  await expect(accountCreationSettings(config)).rejects.toMatchObject({ statusCode: 403 })
})

it('creates and conditionally updates the policy, rejecting stale revisions and invalid rules', async () => {
  const { config, getRow } = database()
  const rules = { ...DEFAULT_ACCOUNT_CREATION_RULES, networkPerHour: 8 }
  expect(await updateAccountCreationSettings(config, 0, rules)).toEqual({ revision: 1, rules })
  expect(getRow()).toMatchObject({ id: 'account-creation-policy-v1', kind: 'account-creation-policy-v1', ttl: -1, revision: 1 })
  await expect(updateAccountCreationSettings(config, 0, rules)).rejects.toMatchObject({ status: 409 })
  await expect(updateAccountCreationSettings(config, 1, { ...rules, installationPerDay: 0 })).rejects.toMatchObject({ status: 400 })
  const updated = await updateAccountCreationSettings(config, 1, DEFAULT_ACCOUNT_CREATION_RULES)
  expect(updated).toEqual({ revision: 2, rules: DEFAULT_ACCOUNT_CREATION_RULES })
  expect(await accountCreationSettings(config)).toEqual(updated)
})

it('allows only one concurrent writer for the same revision', async () => {
  const { config } = database()
  const results = await Promise.allSettled([
    updateAccountCreationSettings(config, 0, DEFAULT_ACCOUNT_CREATION_RULES),
    updateAccountCreationSettings(config, 0, DEFAULT_ACCOUNT_CREATION_RULES),
  ])
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
  expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
  expect((await freshAccountCreationSettings(config)).revision).toBe(1)
})

it('rejects corrupt stored policies and isolates caches by database', async () => {
  const first = database()
  await updateAccountCreationSettings(first.config, 0, DEFAULT_ACCOUNT_CREATION_RULES)
  const second = database()
  expect((await accountCreationSettings(second.config)).revision).toBe(0)
  second.setRow({ id: 'account-creation-policy-v1', kind: 'account-creation-policy-v1', ttl: -1,
    revision: 1, rules: { ...DEFAULT_ACCOUNT_CREATION_RULES, globalPerHour: 0 }, _etag: '1' })
  await expect(freshAccountCreationSettings(second.config)).rejects.toThrow('Invalid account creation policy')
})
