import { beforeEach, expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { newCupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { historicalCupManifest, cupSnapshotRevision } from '../../src/cups/historicalCupManifest.js'
import { readCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { mayPruneVerifiedGhosts, pruneVerifiedCupGhosts } from '../../src/cups/cupVerifiedGhostRetention.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/cups/cupLifecycleStore.js', () => ({ readCupLifecycle: vi.fn() }))
const config = {} as ApiConfig
const week = WEEKLY_CUP_START + 14
const snapshot = { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING }
const revision = cupSnapshotRevision(snapshot)
const manifest = { ...historicalCupManifest(week), snapshot, revision, _etag: '1', verifiedClosureComplete: true as const }
const mature = snapshot.endsAt + 30 * 86_400_000
const state = { ...newCupLifecycle(week), finalization: { week, revision, endsAt: snapshot.endsAt, frozenTimes: [100] } }
beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(readCupLifecycle).mockResolvedValue({ state, etag: 'frozen' })
})
it('retains frames through the full retention window and requires exact durable closure', async () => {
  expect(await mayPruneVerifiedGhosts(config, manifest, mature - 1)).toBe(false)
  expect(await mayPruneVerifiedGhosts(config, manifest, mature)).toBe(true)
  vi.mocked(readCupLifecycle).mockResolvedValue({ state: newCupLifecycle(week), etag: 'open' })
  expect(await mayPruneVerifiedGhosts(config, manifest, mature)).toBe(false)
  vi.mocked(readCupLifecycle).mockResolvedValue({ state: { ...state, finalization: { ...state.finalization, revision: 'f'.repeat(64) } }, etag: 'other' })
  expect(await mayPruneVerifiedGhosts(config, manifest, mature)).toBe(false)
})

it('discovers eligible retention weeks on a Session account without weakening prune guards', async () => {
  const query = vi.fn((_spec: unknown, options: { consistencyLevel?: string }) => {
    if (options.consistencyLevel === 'Strong') throw new Error('Strong reads are invalid on a Session account.')
    return { fetchAll: async () => ({ resources: [] }) }
  })
  vi.mocked(cosmosContainer).mockReturnValue({ items: { query } } as unknown as ReturnType<typeof cosmosContainer>)
  await pruneVerifiedCupGhosts(config, mature)
  expect(query).toHaveBeenCalledWith(expect.anything(), { maxItemCount: 1 })
  expect(readCupLifecycle).not.toHaveBeenCalled()
})
