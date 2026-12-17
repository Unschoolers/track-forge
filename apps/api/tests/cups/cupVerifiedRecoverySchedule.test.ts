import { beforeEach, expect, it, vi } from 'vitest'
import { WEEKLY_CUP_START, weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { activeCupWeek, CupFinalizingError, withEffectiveCupWindow } from '../../src/cups/cupEffectiveSchedule.js'
import { finalizeVerifiedCup } from '../../src/cups/cupFinalization.js'
import { recoverCupProofs } from '../../src/cups/cupVerifiedProofRecovery.js'
import { readCupManifest } from '../../src/cups/weeklyCupManifestStore.js'
import { cupSnapshotRevision, historicalCupManifest } from '../../src/cups/historicalCupManifest.js'
import { FIRST_PARTITIONED_CUP_WEEK } from '../../src/cups/cupStorageLocation.js'
import { maintainPartitionedCupRecovery } from '../../src/cups/cupPartitionRecoverySchedule.js'
import { maintainVerifiedCupRecovery } from '../../src/cups/cupVerifiedRecoverySchedule.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))
vi.mock('../../src/cups/cupPartitionRecoverySchedule.js', () => ({ maintainPartitionedCupRecovery: vi.fn() }))
vi.mock('../../src/cups/cupFinalization.js', () => ({ finalizeVerifiedCup: vi.fn() }))
vi.mock('../../src/cups/cupVerifiedProofRecovery.js', () => ({ recoverCupProofs: vi.fn() }))
vi.mock('../../src/cups/cupEffectiveSchedule.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/cups/cupEffectiveSchedule.js')>(),
  activeCupWeek: vi.fn(), withEffectiveCupWindow: vi.fn(),
}))

const config = {} as ApiConfig
const active = WEEKLY_CUP_START + 21
const now = weeklyCup(active).startsAt + 1000
type Manifest = NonNullable<Awaited<ReturnType<typeof readCupManifest>>> & {
  verifiedRecoveryCheckedAt?: number; verifiedClosureComplete?: true
}
const rows = new Map<number, Manifest>()

function seed(week: number, verified = true): void {
  const snapshot = { ...weeklyCup(week), ...(verified ? { scoring: VERIFIED_CUP_SCORING } : {}) }
  rows.set(week, { ...historicalCupManifest(week), snapshot, revision: cupSnapshotRevision(snapshot),
    admission: 'locked', _etag: String(week) })
}

function candidates(checked: boolean): number[] {
  return [...rows.values()].filter(row => row.snapshot.week < active &&
    row.snapshot.scoring === VERIFIED_CUP_SCORING && !row.verifiedClosureComplete &&
    (row.verifiedRecoveryCheckedAt !== undefined) === checked)
    .sort((a, b) => (a.verifiedRecoveryCheckedAt ?? a.snapshot.week) - (b.verifiedRecoveryCheckedAt ?? b.snapshot.week))
    .slice(0, 2).map(row => row.snapshot.week)
}

beforeEach(() => {
  vi.resetAllMocks()
  rows.clear()
  vi.mocked(activeCupWeek).mockResolvedValue(active)
  vi.mocked(withEffectiveCupWindow).mockImplementation(async (_config, selection) => selection)
  vi.mocked(readCupManifest).mockImplementation(async (_config, week) => rows.get(week))
  vi.mocked(recoverCupProofs).mockResolvedValue(1)
  vi.mocked(finalizeVerifiedCup).mockResolvedValue([100, 200])
  vi.mocked(cosmosContainer).mockReturnValue({
    items: { query: (spec: { query: string }, options: { consistencyLevel?: string }) => {
      if (options.consistencyLevel === 'Strong') throw new Error('Strong reads are invalid on a Session account.')
      return { fetchAll: async () => ({ resources: candidates(spec.query.includes('AND IS_DEFINED(c.verifiedRecoveryCheckedAt)')) }) }
    } },
    item: () => ({ replace: async (row: Manifest) => {
      rows.set(row.snapshot.week, { ...row, _etag: 'checked' })
    } }),
  } as unknown as ReturnType<typeof cosmosContainer>)
})

it('processes the active Cup independently and rotates failed closed weeks durably', async () => {
  seed(active)
  seed(active - 7)
  seed(active - 14)
  seed(active - 21)
  const blocked = active - 21
  vi.mocked(finalizeVerifiedCup).mockImplementation(async (_config, week) => {
    if (week === blocked) throw new CupFinalizingError()
    return [100]
  })
  vi.mocked(recoverCupProofs).mockImplementation(async (_config, week) => {
    if (week === blocked) throw new Error('Original verifier unavailable.')
    return 1
  })
  const report = vi.fn()
  await maintainVerifiedCupRecovery(config, report, () => now)
  expect(recoverCupProofs).toHaveBeenCalledWith(config, active, undefined, now)
  expect(report).toHaveBeenCalledWith(blocked, expect.any(Error))
  expect(rows.get(blocked)?.verifiedRecoveryCheckedAt).toBe(now)
  expect(rows.get(blocked)?.verifiedClosureComplete).toBeUndefined()
  expect(rows.get(active - 14)?.verifiedClosureComplete).toBe(true)
  expect(rows.get(active - 7)?.verifiedClosureComplete).toBeUndefined()
  await maintainVerifiedCupRecovery(config, report, () => now + 300_000)
  expect(rows.get(active - 7)?.verifiedClosureComplete).toBe(true)
  expect(rows.get(blocked)?.verifiedRecoveryCheckedAt).toBe(now + 300_000)
  expect(rows.get(blocked)?.verifiedClosureComplete).toBeUndefined()
})

it('never finalizes or runs proof recovery for legacy manifests', async () => {
  seed(active, false)
  seed(active - 7, false)
  vi.mocked(readCupManifest).mockImplementation(async (_config, week, consistency) => {
    if (consistency === 'Strong') throw new Error('Strong reads are invalid on a Session account.')
    return rows.get(week)
  })
  const report = vi.fn()
  await maintainVerifiedCupRecovery(config, report, () => now)
  expect(recoverCupProofs).not.toHaveBeenCalled()
  expect(finalizeVerifiedCup).not.toHaveBeenCalled()
  expect(report).not.toHaveBeenCalled()
})

it('dispatches new-epoch recovery to cups and continues legacy maintenance if that discovery fails', async () => {
  const current = FIRST_PARTITIONED_CUP_WEEK
  seed(active - 7)
  vi.mocked(activeCupWeek).mockResolvedValue(current)
  const failure = new Error('Partition discovery unavailable')
  vi.mocked(maintainPartitionedCupRecovery).mockRejectedValueOnce(failure)
  const report = vi.fn()
  const clock = () => weeklyCup(current).startsAt + 1000
  await maintainVerifiedCupRecovery(config, report, clock)
  expect(maintainPartitionedCupRecovery).toHaveBeenCalledExactlyOnceWith(config, current, report, clock)
  expect(report).toHaveBeenCalledWith(current, failure)
  expect(finalizeVerifiedCup).toHaveBeenCalledWith(config, active - 7, expect.any(String), clock)
  expect(readCupManifest).not.toHaveBeenCalledWith(config, current)
  expect(rows.get(active - 7)?.verifiedClosureComplete).toBe(true)
})
