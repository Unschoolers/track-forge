import { beforeEach, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { FIRST_PARTITIONED_CUP_WEEK, cupPartitionId } from '../../src/cups/cupStorageLocation.js'
import { createCupRepository, type CupWrite } from '../../src/cups/cupPartitionRepository.js'
import { readPartitionedCupGate, type ObservedCupGate } from '../../src/cups/cupPartitionSchedule.js'
import { readCupManifest } from '../../src/cups/weeklyCupManifestStore.js'
import { finalizePartitionedCup, recoverPartitionedCup } from '../../src/cups/cupPartitionClosure.js'
import { recoverPartitionedHandoff } from '../../src/cups/cupPartitionHandoff.js'
import { maintainPartitionedCupRecovery } from '../../src/cups/cupPartitionRecoverySchedule.js'
import { CupFinalizingError } from '../../src/cups/cupEffectiveSchedule.js'
import { historicalCupManifest, cupSnapshotRevision } from '../../src/cups/historicalCupManifest.js'
import { weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { newCupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/cups/cupPartitionRepository.js', () => ({ createCupRepository: vi.fn() }))
vi.mock('../../src/cups/cupPartitionSchedule.js', () => ({ readPartitionedCupGate: vi.fn() }))
vi.mock('../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))
vi.mock('../../src/cups/cupPartitionHandoff.js', () => ({ recoverPartitionedHandoff: vi.fn() }))
vi.mock('../../src/cups/cupPartitionClosure.js', () => ({ finalizePartitionedCup: vi.fn(), recoverPartitionedCup: vi.fn() }))

const config = {} as ApiConfig
const first = FIRST_PARTITIONED_CUP_WEEK
const active = first + 21
const now = weeklyCup(active).startsAt + 1000
const gates = new Map<number, ObservedCupGate>()
type Manifest = NonNullable<Awaited<ReturnType<typeof readCupManifest>>>
const manifests = new Map<number, Manifest>()

function seed(week: number) {
  const snapshot = { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING }
  const revision = cupSnapshotRevision(snapshot)
  manifests.set(week, { ...historicalCupManifest(week), snapshot, revision, _etag: 'manifest', admission: 'locked' })
  gates.set(week, { etag: 'gate', sessionToken: 'session', document: {
    id: 'lifecycle-v1', kind: 'weekly-cup-lifecycle', schemaVersion: 1, ttl: -1, cupId: cupPartitionId(week), revision,
    effectiveWindow: { startsAt: snapshot.startsAt, endsAt: snapshot.endsAt }, state: newCupLifecycle(week),
  } })
}

function candidates(checked: boolean, limit: number): number[] {
  return [...gates.values()].map(gate => gate.document).filter(row => row.state.week < active &&
    (row.state.finalization?.frozenTimes === undefined || (row.outgoingHandoff && !row.handoffAcknowledged)) && (row.recoveryCheckedAt !== undefined) === checked)
    .sort((a, b) => (a.recoveryCheckedAt ?? a.state.week) - (b.recoveryCheckedAt ?? b.state.week))
    .slice(0, limit).map(row => row.state.week)
}

beforeEach(() => {
  vi.resetAllMocks()
  gates.clear()
  manifests.clear()
  vi.mocked(readCupManifest).mockImplementation(async (_config, week) => manifests.get(week))
  vi.mocked(readPartitionedCupGate).mockImplementation(async (_repository, week) => gates.get(week))
  vi.mocked(createCupRepository).mockImplementation((_config, week) => ({
    read: vi.fn(), query: vi.fn(), commit: async (writes: readonly CupWrite[]) => {
      const gate = gates.get(week), write = writes[0]
      if (!gate || write?.kind !== 'replace' || write.etag !== gate.etag) return false
      gates.set(week, { ...gate, document: write.document as ObservedCupGate['document'] })
      return true
    },
  }))
  vi.mocked(cosmosContainer).mockImplementation((_config, name) => {
    expect(name).toBe('cups')
    return { items: { query: (spec: { query: string }, options: { maxItemCount: number; consistencyLevel?: string }) => {
      expect(options.consistencyLevel).toBeUndefined()
      return { fetchAll: async () => ({ resources: candidates(spec.query.includes('AND IS_DEFINED(c.recoveryCheckedAt)'), options.maxItemCount) }) }
    } } } as unknown as ReturnType<typeof cosmosContainer>
  })
  vi.mocked(recoverPartitionedCup).mockResolvedValue(1)
  vi.mocked(finalizePartitionedCup).mockImplementation(async (_config, week) => {
    if (week === first) throw new CupFinalizingError()
    const gate = gates.get(week)
    if (!gate) throw new Error('Missing gate')
    const { document } = gate
    gates.set(week, { ...gate, document: { ...document, state: { ...document.state,
      finalization: { week, revision: document.revision, endsAt: document.effectiveWindow.endsAt, frozenTimes: [100] } } } })
    return [100]
  })
})

it('keeps active recovery independent, rotates failed older gates and skips frozen standings', async () => {
  for (const week of [first, first + 7, first + 14, active]) seed(week)
  vi.mocked(recoverPartitionedCup).mockImplementation(async (_config, week) => {
    if (week === first) throw new Error('Original verifier unavailable')
    return 1
  })
  const report = vi.fn(), clock = () => now
  await maintainPartitionedCupRecovery(config, active, report, clock)
  expect(recoverPartitionedCup).toHaveBeenCalledWith(config, active, clock)
  expect(report).toHaveBeenCalledWith(first, expect.any(Error))
  expect(gates.get(first)?.document.recoveryCheckedAt).toBe(now)
  expect(gates.get(first)?.document.state.finalization).toBeUndefined()
  expect(gates.get(first + 7)?.document.state.finalization?.frozenTimes).toEqual([100])
  expect(gates.get(first + 14)?.document.state.finalization).toBeUndefined()
  await maintainPartitionedCupRecovery(config, active, report, () => now + 300_000)
  expect(gates.get(first + 14)?.document.state.finalization?.frozenTimes).toEqual([100])
  expect(gates.get(first)?.document.recoveryCheckedAt).toBe(now + 300_000)
  expect(vi.mocked(finalizePartitionedCup).mock.calls.filter(([, week]) => week === first + 7)).toHaveLength(1)
})

it('does not create a gate or attempt recovery for an unpublished first Cup', async () => {
  const report = vi.fn()
  await maintainPartitionedCupRecovery(config, first, report, () => now)
  expect(createCupRepository).not.toHaveBeenCalled()
  expect(recoverPartitionedCup).not.toHaveBeenCalled()
  expect(finalizePartitionedCup).not.toHaveBeenCalled()
  expect(report).not.toHaveBeenCalled()
})

it('recovers an interrupted handoff even after its predecessor standings are frozen', async () => {
  seed(first + 7)
  seed(active)
  const week = first + 7
  const gate = gates.get(week)
  if (!gate) throw new Error('Missing gate')
  const { document } = gate
  const cutoff = document.effectiveWindow.endsAt - 86_400_000
  const handoff = { week, revision: document.revision, nextRevision: 'b'.repeat(64), cutoff, originalEnd: document.effectiveWindow.endsAt }
  gates.set(week, { ...gate, document: { ...document, outgoingHandoff: handoff,
    effectiveWindow: { ...document.effectiveWindow, endsAt: cutoff },
    state: { ...document.state, finalization: { week, revision: document.revision, endsAt: cutoff, frozenTimes: [100] } } } })
  const failure = new Error('Successor write unavailable')
  vi.mocked(recoverPartitionedHandoff).mockImplementation(async (_config, id) => {
    if (id === week) throw failure
  })
  const report = vi.fn()
  await maintainPartitionedCupRecovery(config, active, report, () => now)
  expect(recoverPartitionedHandoff).toHaveBeenCalledWith(config, week, expect.any(Function))
  expect(report).toHaveBeenCalledWith(week, failure)
  expect(gates.get(week)?.document.recoveryCheckedAt).toBe(now)
  expect(gates.get(week)?.document.state.finalization?.frozenTimes).toEqual([100])
})
