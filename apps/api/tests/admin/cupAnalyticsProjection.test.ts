import type { Container, FeedOptions, SqlQuerySpec } from '@azure/cosmos'
import { beforeEach, expect, it, vi } from 'vitest'
import { projectCupAnalytics, readCupAnalytics } from '../../src/admin/cupAnalyticsReport.js'
import { activeCupWeek } from '../../src/cups/cupEffectiveSchedule.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'

const week = 20822
const now = 2000
vi.mock('../../src/cups/cupEffectiveSchedule.js', () => ({ activeCupWeek: vi.fn() }))
vi.mock('../../src/cups/cupPartitionRepository.js', () => ({ createCupRepository: (_config: unknown, week: number) => ({ week }) }))
vi.mock('../../src/cups/cupPartitionSchedule.js', () => ({
  readPartitionedCupGate: async (_repository: unknown, week: number) => ({
    sessionToken: `session-${week}`, document: { revision: `revision-${week}`, effectiveWindow: { startsAt: 1000, endsAt: 5000 } },
  }),
  partitionedCupArtifactsFrozen: () => false,
}))
vi.mock('../../src/cups/cupPartitionParticipant.js', () => ({
  partitionSelection: async () => ({ snapshot: { scoring: 'verified-v1', trackIds: ['one'] } }),
}))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))

const participant = {
  userId: 'private-owner', issued: true, completed: 0, abandoned: 0,
  abandoning: false, retired: false, issuedAt: 1000, receipts: [],
}

function fixture(participants: unknown[], endless = false) {
  const upsert = vi.fn(async (_item: unknown) => ({}))
  const fetchPage = vi.fn(async () => ({ resources: [] }))
  const query = vi.fn((spec: SqlQuerySpec, _options: FeedOptions) => {
    const activity = spec.parameters?.[0]?.value === 'official-cup-attempt'
    const rows = activity ? participants : []
    let requested = false
    return {
      hasMoreResults: () => (activity && endless) || !requested,
      fetchNext: async () => {
        requested = true
        return activity && endless ? fetchPage() : { resources: rows }
      },
    }
  })
  vi.mocked(cosmosContainer).mockImplementation((_config, name) => ({ items: name === 'cups' ? { query } : { upsert } }) as unknown as Container)
  return { upsert, query, fetchPage }
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(activeCupWeek).mockResolvedValue(week)
})

it('scopes the snapshot to the current and previous Cup revisions and persists aggregate fields only', async () => {
  const { query, upsert } = fixture([participant])
  await projectCupAnalytics({}, now)
  expect(query).toHaveBeenCalledTimes(6)
  expect(query.mock.calls.map(([spec, options]) => [spec.parameters?.[1]?.value, options.sessionToken])).toEqual([
    ['revision-20822', 'session-20822'], ['revision-20822', 'session-20822'], ['revision-20822', 'session-20822'],
    ['revision-20815', 'session-20815'], ['revision-20815', 'session-20815'], ['revision-20815', 'session-20815'],
  ])
  expect(new Set(query.mock.calls.map(([, options]) => options.partitionKey)).size).toBe(2)
  expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
    caughtUpAt: now, limited: false, returningPlayers: 1,
    current: expect.objectContaining({ week, participants: 1 }),
    previous: expect.objectContaining({ week: 20815, participants: 1 }),
  }))
  expect(JSON.stringify(upsert.mock.calls)).not.toContain(participant.userId)
})

it('aborts each budget-limited iterator and withholds incomplete summaries', async () => {
  const { upsert, fetchPage } = fixture([], true)
  await projectCupAnalytics({}, now)
  expect(fetchPage).toHaveBeenCalledTimes(24)
  expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
    limited: true, current: null, previous: null, returningPlayers: null,
  }))
})

it('distinguishes an unavailable rollup from a measured empty Cup', async () => {
  const missing = { item: () => ({ read: async () => { throw Object.assign(new Error('Missing item'), { code: 404 }) } }) } as unknown as Container
  expect(await readCupAnalytics(missing)).toMatchObject({ caughtUpAt: null, current: null, limited: false })
})

it('reports a measured empty Cup while leaving a pre-cutover comparison unavailable', async () => {
  vi.mocked(activeCupWeek).mockResolvedValue(20815)
  const { upsert, query } = fixture([])
  await projectCupAnalytics({}, now)
  expect(query).toHaveBeenCalledTimes(3)
  expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
    limited: false, previous: null, returningPlayers: null,
    current: expect.objectContaining({
      participants: 0, finishers: 0, completionIntents: 0, meanElapsedMs: null, meanRaceMs: null,
      rounds: [{ issued: 0, verified: 0, abandoned: 0, unfinished: 0 }],
    }),
  }))
})

it('retains the other Cup when only one revision exceeds the row budget', async () => {
  const { upsert, query } = fixture([])
  const original = query.getMockImplementation()
  if (!original) throw new Error('Missing Cup source query.')
  query.mockImplementation((spec, options) => {
    if (spec.parameters?.[0]?.value !== 'official-cup-attempt') return original(spec, options)
    const current = spec.parameters[1]?.value === 'revision-20822'
    const rows = Array.from({ length: current ? 1001 : 1000 }, (_, index) => ({ ...participant, userId: `driver-${index}` }))
    return {
      hasMoreResults: () => rows.length > 0,
      fetchNext: async () => ({ resources: rows.splice(0, 200) }),
    }
  })
  await projectCupAnalytics({}, now)
  expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
    limited: true, current: null, returningPlayers: null,
    previous: expect.objectContaining({ participants: 1000 }),
  }))
})

it('surfaces a failed read instead of reporting there was no projection', async () => {
  const failure = Object.assign(new Error('Cosmos authorization denied'), { code: 403 })
  const store = { item: () => ({ read: async () => { throw failure } }) } as unknown as Container
  await expect(readCupAnalytics(store)).rejects.toBe(failure)
})
