import { afterEach, expect, it, vi } from 'vitest'
import { activePlayerActivity, activePlayerIds } from './playerPresence.js'
import { cosmosContainer } from './cloudCosmos.js'

vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('./cosmosErrors.js', () => ({
  isConflictError: () => false,
  isNotFoundError: () => false,
  isPreconditionFailedError: () => false,
  withCosmosRetry: (run: () => Promise<unknown>) => run(),
}))
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks() })

const now = 1_800_000_000_000
const config = {} as Parameters<typeof activePlayerActivity>[0]

function setup() {
  const queries: { query: string; parameters?: { name: string; value: number }[] }[] = []
  const items = {
    query: (spec: { query: string; parameters?: { name: string; value: number }[] }) => {
      queries.push(spec)
      return { fetchAll: async () => ({ resources: spec.query.includes('inbox-presence')
        ? [{ userId: '123', lastConnectedAt: now - 2 * 86_400_000 }, { userId: 'bad/id', lastConnectedAt: now }]
        : spec.query.includes('id = "progress"')
          ? [{ userId: '123', _ts: Math.floor((now - 20 * 86_400_000) / 1000) }, { userId: '456', _ts: Math.floor((now - 10 * 86_400_000) / 1000) }]
          : spec.query.includes('device-session') ? [{ userId: '789', _ts: Math.floor((now - 5 * 86_400_000) / 1000) }]
          : spec.query.includes('account-deletion-job') ? ['456'] : [] }) }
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
  expect(await activePlayerIds(config, now)).toEqual(['123'])
  expect(queries).toHaveLength(6)
  expect(queries.slice(0, 3).map(query => query.query)).toEqual([
    'SELECT c.userId,c.lastConnectedAt FROM c WHERE c.kind = "inbox-presence" AND c.lastConnectedAt >= @cutoff',
    'SELECT c.userId,c._ts FROM c WHERE c.id = "progress" AND c._ts >= @seconds',
    'SELECT VALUE c.userId FROM c WHERE c.kind = "account-deletion-job"',
  ])
  expect(queries[0]?.parameters).toEqual([{ name: '@cutoff', value: now - 90 * 86_400_000 }])
  expect(queries[1]?.parameters).toEqual([{ name: '@seconds', value: Math.floor((now - 90 * 86_400_000) / 1000) }])
})

it('uses enabled device sessions and keeps legacy cutoff units', async () => {
  vi.stubEnv('TRACKFORGE_SESSIONS_ENABLED', 'true')
  const { queries } = setup()
  const activity = await activePlayerActivity(config, now)
  expect(activity).toEqual([
    { userId: '123', lastActivityAt: now - 2 * 86_400_000 },
    { userId: '789', lastActivityAt: now - 5 * 86_400_000 },
  ])
  const sessionQuery = queries.find(query => query.query.includes('device-session'))
  expect(sessionQuery?.parameters).toEqual([{ name: '@seconds', value: Math.floor((now - 90 * 86_400_000) / 1000) }])
})
