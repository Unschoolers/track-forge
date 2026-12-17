import { requireFixture } from '../../../../../tests/fixtures/requireFixture.js'
import { beforeEach, expect, it, vi } from 'vitest'
import { weeklyCup, WEEKLY_CUP_START } from '../../../../../src/domain/race/cupLeaderboard.js'
import { VERIFIED_CUP_SCORING } from '../../../../../src/domain/race/weeklyCupConfiguration.js'
import { newCupLifecycle, reserveCupWriter, reserveCupProofWriter } from '../../../../../src/domain/race/cupLifecycle.js'
import { historicalCupManifest, cupSnapshotRevision } from '../../../src/cups/historicalCupManifest.js'
import { executeEarlyCupAdvance } from '../../../src/admin/cups/adminCupAdvance.js'
import { readCupLifecycle, commitCupLifecycleSnapshot } from '../../../src/cups/cupLifecycleStore.js'
import { readCupManifest } from '../../../src/cups/weeklyCupManifestStore.js'
import { requireCupAdvanceRelease } from '../../../src/cups/cupPublicationRelease.js'
import { cosmosAccountTopology, cosmosContainer } from '../../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../../src/infrastructure/config.js'

vi.mock('../../../src/cups/cupLifecycleStore.js', () => ({ readCupLifecycle: vi.fn(), commitCupLifecycleSnapshot: vi.fn() }))
vi.mock('../../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))
vi.mock('../../../src/cups/cupPublicationRelease.js', () => ({ requireCupAdvanceRelease: vi.fn() }))
vi.mock('../../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn(), cosmosAccountTopology: vi.fn() }))
const config = {} as ApiConfig
const week = WEEKLY_CUP_START + 14
const previous = historicalCupManifest(week)
const snapshot = { ...weeklyCup(week + 7), title: 'Green Monster' }
const next = { ...historicalCupManifest(week + 7), snapshot, admission: 'open' as const,
  revision: cupSnapshotRevision(snapshot), _etag: 'next' }
const body = { action: 'advance', confirmed: true, week, previousRevision: previous.revision, nextRevision: next.revision }
const cutoff = previous.snapshot.startsAt + 86400000
const query = vi.fn()
let state = newCupLifecycle(week)

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(cosmosAccountTopology).mockResolvedValue({ consistency: 'Strong', singleRegion: true })
  state = newCupLifecycle(week)
  vi.mocked(readCupLifecycle).mockImplementation(async () => ({ state, etag: 'gate' }))
  vi.mocked(readCupManifest).mockImplementation(async (_config, id) => id === week + 7 ? next : undefined)
  vi.mocked(commitCupLifecycleSnapshot).mockImplementation(async (_config, _observed, committed) => { state = committed })
  query.mockReturnValue({ fetchAll: async () => ({ resources: [100, 200, 200] }) })
  vi.mocked(cosmosContainer).mockReturnValue({ items: { query } } as unknown as ReturnType<typeof cosmosContainer>)
})

it('archives a legacy selection, preserves its exact revision and advances once with frozen standings', async () => {
  const result = await executeEarlyCupAdvance(config, body, () => cutoff)
  expect(result.previous).toMatchObject({ week, revision: previous.revision, endsAt: cutoff })
  expect(result.next).toMatchObject({ week: week + 7, revision: next.revision, startsAt: cutoff, endsAt: snapshot.endsAt })
  expect(state.committed?.frozenTimes).toEqual([100, 200, 200])
  expect(readCupLifecycle).toHaveBeenCalledWith(config, week, 'Strong')
  expect(readCupManifest).toHaveBeenCalledWith(config, week + 7, 'Strong')
  expect(query).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ consistencyLevel: 'Strong' }))
  expect(commitCupLifecycleSnapshot).toHaveBeenCalledWith(config, { state: newCupLifecycle(week), etag: 'gate' }, state, previous)
  expect(await executeEarlyCupAdvance(config, body, () => cutoff + 10000)).toEqual(result)
  expect(commitCupLifecycleSnapshot).toHaveBeenCalledTimes(1)
})

it('refuses stale selection, outstanding score mutation and incompatible releases without committing', async () => {
  await expect(executeEarlyCupAdvance(config, { ...body, nextRevision: 'a'.repeat(64) }, () => cutoff)).rejects.toMatchObject({ status: 409 })
  state = requireFixture(reserveCupWriter(state, { token: 'b'.repeat(32), week, purpose: 'score' }))
  await expect(executeEarlyCupAdvance(config, body, () => cutoff)).rejects.toMatchObject({ status: 409 })
  vi.mocked(requireCupAdvanceRelease).mockImplementation(() => { throw new Error('Incompatible release') })
  await expect(executeEarlyCupAdvance(config, body, () => cutoff)).rejects.toThrow('Incompatible release')
  expect(commitCupLifecycleSnapshot).not.toHaveBeenCalled()
})

it('allows an empty Cup and preserves the successor end date', async () => {
  query.mockReturnValue({ fetchAll: async () => ({ resources: [] }) })
  expect((await executeEarlyCupAdvance(config, body, () => cutoff)).next.endsAt).toBe(snapshot.endsAt)
  expect(state.committed?.frozenTimes).toEqual([])
})

it('does not commit if Cosmos refuses the required strongly consistent standings read', async () => {
  query.mockReturnValue({ fetchAll: async () => { throw { code: 400 } } })
  await expect(executeEarlyCupAdvance(config, body, () => cutoff)).rejects.toEqual({ code: 400 })
  expect(commitCupLifecycleSnapshot).not.toHaveBeenCalled()
  expect(state.committed).toBeNull()
})


it('advances a verified Cup with pending accepted proofs without freezing partial standings', async () => {
  const verifiedSnapshot = { ...previous.snapshot, scoring: VERIFIED_CUP_SCORING }
  const current = { ...previous, snapshot: verifiedSnapshot, revision: cupSnapshotRevision(verifiedSnapshot),
    admission: 'locked' as const, _etag: 'current' }
  vi.mocked(readCupManifest).mockImplementation(async (_config, id) => id === week ? current : id === week + 7 ? next : undefined)
  const proof = { userId: '123', jobId: '1'.repeat(64), revision: current.revision, fingerprint: '2'.repeat(64), receivedAt: cutoff - 1 }
  state = requireFixture(reserveCupProofWriter(state, 'b'.repeat(32), proof,
    { week, revision: current.revision, endsAt: verifiedSnapshot.endsAt }, cutoff - 1))
  const result = await executeEarlyCupAdvance(config, { ...body, previousRevision: current.revision }, () => cutoff)
  expect(result.next.startsAt).toBe(cutoff)
  expect(state.committed?.verifiedPending).toBe(true)
  expect(state.committed?.frozenTimes).toBeUndefined()
  expect(state.writers[0]?.proof).toEqual(proof)
  expect(query).not.toHaveBeenCalled()
  expect(await executeEarlyCupAdvance(config, { ...body, previousRevision: current.revision }, () => cutoff + 1000)).toEqual(result)
  expect(commitCupLifecycleSnapshot).toHaveBeenCalledTimes(1)
})
