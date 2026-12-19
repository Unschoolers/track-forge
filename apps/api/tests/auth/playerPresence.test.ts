import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { activePlayerActivity, activePlayerIds } from '../../src/auth/playerPresence.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/infrastructure/cosmosErrors.js', () => ({
  isConflictError: () => false,
  isNotFoundError: () => false,
  isPreconditionFailedError: () => false,
  withCosmosRetry: (run: () => Promise<unknown>) => run(),
}))
beforeEach(() => vi.stubEnv('TRACKFORGE_SESSIONS_ENABLED', 'false'))
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

const now = 1_800_000_000_000
const config = {} as Parameters<typeof activePlayerActivity>[0]

function setup(includeLargePresenceSet = false) {
  const queries: { query: string; parameters?: { name: string; value: number }[]; maxItemCount?: number }[] = []
  const items = {
    query: (spec: { query: string; parameters?: { name: string; value: number }[] }, options: { maxItemCount: number }) => {
      queries.push({ ...spec, ...options })
      const resources = spec.query.includes('inbox-presence')
        ? [{ userId: '123', lastConnectedAt: now - 2 * 86_400_000 }, { userId: 'bad/id', lastConnectedAt: now }, ...(includeLargePresenceSet
          ? Array.from({ length: 101 }, (_, index) => ({ userId: String(10_000 + index), lastConnectedAt: now })) : [])]
        : spec.query.includes('id = "progress"')
          ? [{ userId: '123', _ts: Math.floor((now - 20 * 86_400_000) / 1000) }, { userId: '456', _ts: Math.floor((now - 10 * 86_400_000) / 1000) }]
          : spec.query.includes('device-session') ? [{ userId: '789', _ts: Math.floor((now - 5 * 86_400_000) / 1000) }]
          : spec.query.includes('account-deletion-job') ? ['456'] : []
      let offset = 0
      return {
        hasMoreResults: () => offset < resources.length,
        fetchNext: async () => {
          const page = resources.slice(offset, offset + options.maxItemCount)
          offset += page.length
          return { resources: page }
        },
      }
    },
  }
  vi.mocked(cosmosContainer).mockReturnValue({ items } as unknown as ReturnType<typeof cosmosContainer>)
  return { queries }
}

it('shares one bounded activity source while preserving the sorted notification audience', async () => {
  const { queries } = setup()
  const activity = await activePlayerActivity(config, now)
  expect(activity).toEqual([
    { userId: '123', lastActivityAt: now - 2 * 86_400_000 },
  ])
  const initialQueries = [...queries]
  expect(await activePlayerIds(config, now)).toEqual(['123'])
  expect(queries).toHaveLength(6)
  expect(queries.map(query => query.query)).toContain('SELECT VALUE c.userId FROM c WHERE c.kind = "account-deletion-job"')
  expect(queries.filter(query => query.query.includes('inbox-presence')).map(query => query.parameters)).toEqual([
    [{ name: '@cutoff', value: now - 90 * 86_400_000 }],
    [{ name: '@cutoff', value: now - 90 * 86_400_000 }],
  ])
  expect(queries.filter(query => query.query.includes('id = "progress"')).map(query => query.parameters)).toEqual([
    [{ name: '@seconds', value: Math.floor((now - 90 * 86_400_000) / 1000) }],
    [{ name: '@seconds', value: Math.floor((now - 90 * 86_400_000) / 1000) }],
  ])
  expect(queries.every(query => query.maxItemCount === 100)).toBe(true)
  const deletionQueryIndex = initialQueries.findIndex(query => query.query.includes('account-deletion-job'))
  const lastActivityQueryIndex = Math.max(...initialQueries.filter(query => query.query.includes('inbox-presence') || query.query.includes('id = "progress"')).map(query => initialQueries.indexOf(query)))
  expect(deletionQueryIndex).toBeGreaterThan(lastActivityQueryIndex)
})

it('consumes all activity pages without changing the unique player result', async () => {
  const { queries } = setup(true)
  const activity = await activePlayerActivity(config, now)
  expect(activity).toHaveLength(102)
  expect(activity.find(row => row.userId === '10100')?.lastActivityAt).toBe(now)
  expect(queries.filter(query => query.query.includes('inbox-presence'))).toHaveLength(1)
})

it('uses enabled device sessions and keeps legacy cutoff units', async () => {
  vi.stubEnv('TRACKFORGE_SESSIONS_ENABLED', 'true')
  const { queries } = setup()
  const activity = await activePlayerActivity(config, now)
  expect(activity).toEqual([
    { userId: '123', lastActivityAt: now - 2 * 86_400_000 },
    { userId: '789', lastActivityAt: now - 5 * 86_400_000 },
  ])
  const sessionQueries = queries.filter(query => query.query.includes('device-session'))
  expect(sessionQueries).toHaveLength(1)
  expect(sessionQueries[0]?.parameters).toEqual([{ name: '@seconds', value: Math.floor((now - 90 * 86_400_000) / 1000) }])
})
