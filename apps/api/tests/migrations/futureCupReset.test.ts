import { beforeEach, expect, it, vi } from 'vitest'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { newCupLifecycle } from '../../../../src/domain/race/cupLifecycle.js'
import { WEEKLY_CUP_START } from '../../../../src/domain/race/cupLeaderboard.js'
import { readDedicatedCupCutover } from '../../src/cups/cupCutoverEvidence.js'
import { createFutureCupReset } from '../../src/migrations/futureCupReset.js'
import { RESET_RECEIPT_ID, RESET_ROW_LIMIT, type ResetRow } from '../../src/migrations/futureCupResetPolicy.js'
import { FIRST_PARTITIONED_CUP_WEEK } from '../../src/cups/cupStorageLocation.js'
import { cupWeekPartition, historicalCupManifest } from '../../src/cups/historicalCupManifest.js'
import { readLegacyCupLifecycle as readCupLifecycle } from '../../src/cups/cupLifecycleStore.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

vi.mock('../../src/cups/cupCutoverEvidence.js', () => ({ readDedicatedCupCutover: vi.fn() }))
vi.mock('../../src/cups/cupPartitionSchedule.js', () => ({ readPartitionedCupGate: vi.fn() }))
vi.mock('../../src/cups/cupScheduleLock.js', () => ({ withCupScheduleLock: async (_config: unknown, _operation: unknown, work: (mark: () => void, guard: object) => unknown) => work(() => {}, {}) }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('../../src/cups/cupLifecycleStore.js', () => ({ readLegacyCupLifecycle: vi.fn() }))
const config = {} as ApiConfig
const first = FIRST_PARTITIONED_CUP_WEEK
const partition = cupWeekPartition(first)
const historical = cupWeekPartition(first - 7)
const day = 86_400_000
let now: number
const phase = vi.fn()
const migration = createFutureCupReset(() => config, () => now)
const partitions = new Map<string, ResetRow[]>()
const batch = vi.fn()
const playerHits = vi.fn()
const scoreHits = vi.fn()
const queries = vi.fn()

function manifest(week = first): ResetRow {
  // Cosmos returns JSON documents, not in-memory objects containing undefined fields.
  return JSON.parse(JSON.stringify({ ...historicalCupManifest(week), admission: 'open', _etag: 'manifest-etag' })) as ResetRow
}
function revision(week = first): ResetRow {
  const row = manifest(week)
  const { admission: _admission, ...rest } = row
  return { ...rest, id: `revision:${row.revision}`, kind: 'weekly-cup-revision', _etag: 'revision-etag' }
}
function lifecycle(week = first): ResetRow {
  return { id: 'lifecycle-v1', userId: cupWeekPartition(week), kind: 'weekly-cup-lifecycle',
    schemaVersion: 1, ttl: -1, state: newCupLifecycle(week), _etag: 'lifecycle-etag' }
}
function originalRows() { return [manifest(), lifecycle(), revision()] }
function put(rows: ResetRow[]) { partitions.set(partition, rows) }

beforeEach(() => {
  vi.resetAllMocks()
  now = first * day - day
  partitions.clear()
  put(originalRows())
  playerHits.mockResolvedValue({ resources: [] })
  scoreHits.mockResolvedValue({ resources: [] })
  vi.mocked(cosmosContainer).mockImplementation((_config, name) => ({
    items: {
      query: (spec: { query: string; parameters?: { name: string; value: unknown }[] }, options: { partitionKey?: string }) => {
        queries(name, spec, options)
        return { fetchAll: async () => {
          if (name === 'players') return playerHits()
          if (name === 'records') return scoreHits()
          if (options.partitionKey) return { resources: partitions.get(options.partitionKey) ?? [] }
          const after = String(spec.parameters?.find(p => p.name === '@after')?.value)
          return { resources: [...partitions.keys()].sort().filter(key => key > after).slice(0, 1) }
        } }
      },
      batch,
    },
  }) as unknown as ReturnType<typeof cosmosContainer>)
  batch.mockImplementation(async (operations: { operationType: string; id?: string; ifMatch?: string; resourceBody?: ResetRow }[], key: string) => {
    expect(key).toBe(partition)
    const current = requireFixture(partitions.get(key))
    const receipt = requireFixture(operations[0]?.resourceBody)
    expect(operations[0]?.operationType).toBe('Create')
    for (const op of operations.slice(1)) {
      expect(op.operationType).toBe('Delete')
      expect(op.ifMatch).toBe(current.find(row => row.id === op.id)?._etag)
    }
    partitions.set(key, [{ ...receipt, _etag: 'receipt-etag' }])
    return { result: operations.map(op => ({ statusCode: op.operationType === 'Create' ? 201 : 204 })) }
  })
})

it('plans one partition, binds exact ETags and creates rollback evidence atomically with deletion', async () => {
  partitions.set(historical, [manifest(first - 7)])
  const skipped = requireFixture(await migration.plan(undefined, phase))
  expect(skipped).toMatchObject({ next: historical, operations: 0, counts: { blockedWeeks: 0 } })
  const plan = requireFixture(await migration.plan(skipped.next, phase))
  expect(plan).toMatchObject({ next: partition, operations: 3, counts: { eligibleDocuments: 3, blockedWeeks: 0 } })
  expect(await migration.plan(skipped.next, phase)).toEqual(plan)
  expect(batch).not.toHaveBeenCalled()
  expect(await migration.apply(plan, phase)).toEqual({ applied: 3, counts: { deletedDocuments: 3, rollbackReceipts: 1 }, diagnostics: { week: first, rollbackReceiptCreated: true } })
  expect(batch).toHaveBeenCalledTimes(1)
  const receipt = requireFixture(partitions.get(partition)?.[0])
  expect(receipt).toMatchObject({ id: RESET_RECEIPT_ID, documents: [lifecycle(), manifest(), revision()] })
  expect(partitions.get(historical)).toEqual([manifest(first - 7)])
  expect(await migration.plan(skipped.next, phase)).toMatchObject({ operations: 0, counts: { eligibleDocuments: 0, blockedWeeks: 0 } })
  expect(await migration.plan(partition, phase)).toBeUndefined()
})

it.each([
  { ...manifest(), admission: 'locked' },
  { ...manifest(), admission: 'closed' },
  { ...manifest(), revision: 'invalid' },
  { ...revision(), userId: historical },
  { ...lifecycle(), state: { ...newCupLifecycle(first), writers: [{ token: 'a'.repeat(32), week: first, purpose: 'score' }] } },
  { ...lifecycle(), state: { ...newCupLifecycle(first), advanceToken: 'a'.repeat(32) } },
  { ...manifest(), id: 'unexpected', kind: 'other' },
])('blocks unexpected or unsafe row $kind / $id', async row => {
  put([row])
  const plan = requireFixture(await migration.plan(undefined, phase))
  expect(plan).toMatchObject({ operations: 0, counts: { eligibleDocuments: 0, blockedWeeks: 1 } })
  expect(await migration.apply(plan, phase).catch(error => error)).toMatchObject({ status: 409 })
  expect(batch).not.toHaveBeenCalled()
})

it('rejects more than the bounded number of documents', async () => {
  put(Array.from({ length: RESET_ROW_LIMIT + 1 }, () => revision()))
  expect(await migration.plan(undefined, phase)).toMatchObject({ operations: 0, counts: { blockedWeeks: 1 } })
})

it('blocks observed competition data even when the manifest is open', async () => {
  playerHits.mockResolvedValueOnce({ resources: ['attempt'] })
  expect(await migration.plan(undefined, phase)).toMatchObject({ operations: 0, counts: { blockedWeeks: 1 } })
  scoreHits.mockResolvedValueOnce({ resources: ['rank'] })
  expect(await migration.plan(undefined, phase)).toMatchObject({ operations: 0, counts: { blockedWeeks: 1 } })
  expect(batch).not.toHaveBeenCalled()
})

it('blocks an active or early-adjusted epoch, and any outstanding successor writer', async () => {
  now = first * day
  expect(await migration.plan(undefined, phase)).toMatchObject({ operations: 0, counts: { blockedWeeks: 1 } })
  now = first * day - day
  vi.mocked(readCupLifecycle).mockImplementation(async (_config, week) => week === WEEKLY_CUP_START ? {
    etag: 'calendar', state: { ...newCupLifecycle(week), calendarAdjustments: [{
      week: first - 7, revision: 'a'.repeat(64), startsAt: (first - 7) * day, endsAt: (first - 2) * day,
    }] },
  } : undefined)
  expect(await migration.plan(undefined, phase)).toMatchObject({ operations: 0, counts: { blockedWeeks: 1 } })
  vi.mocked(readCupLifecycle).mockImplementation(async (_config, week) => week === first - 7 ? {
    etag: 'gate', state: { ...newCupLifecycle(week), writers: [{ token: 'b'.repeat(32), week: first, purpose: 'schedule' }] },
  } : undefined)
  expect(await migration.plan(undefined, phase)).toMatchObject({ operations: 0, counts: { blockedWeeks: 1 } })
})

it('rechecks exact approved documents and time before writing', async () => {
  const plan = requireFixture(await migration.plan(undefined, phase))
  put([{ ...manifest(), _etag: 'new-etag' }, lifecycle(), revision()])
  await expect(migration.apply(plan, phase)).rejects.toMatchObject({ status: 409 })
  put(originalRows())
  now = first * day
  await expect(migration.apply(plan, phase)).rejects.toMatchObject({ status: 409 })
  expect(batch).not.toHaveBeenCalled()
})

it('propagates storage errors and conditional conflicts without retrying a destructive transaction', async () => {
  playerHits.mockRejectedValueOnce(new Error('Storage unavailable'))
  await expect(migration.plan(undefined, phase)).rejects.toThrow('Storage unavailable')
  const plan = requireFixture(await migration.plan(undefined, phase))
  batch.mockResolvedValueOnce({ result: [{ statusCode: 424 }, { statusCode: 412 }] })
  await expect(migration.apply(plan, phase)).rejects.toMatchObject({ status: 409 })
  expect(batch).toHaveBeenCalledTimes(1)
  expect(partitions.get(partition)).toEqual(originalRows())
})

it('replans safely after an ambiguous successful commit acknowledgement', async () => {
  const plan = requireFixture(await migration.plan(undefined, phase))
  const commit = requireFixture(batch.getMockImplementation())
  batch.mockImplementationOnce(async (...args) => { await commit(...args); throw new Error('Lost acknowledgement') })
  await expect(migration.apply(plan, phase)).rejects.toThrow('Lost acknowledgement')
  expect(batch).toHaveBeenCalledTimes(1)
  expect(await migration.plan(undefined, phase)).toMatchObject({ operations: 0, counts: { blockedWeeks: 0 } })
})

it('returns safe document, calendar and activity diagnostics for blocked weeks', async () => {
  put([{ ...manifest(), admission: 'locked' }])
  const row = await migration.plan(undefined, phase)
  expect(row?.diagnostics).toMatchObject({ week: first, reason: 'partitionIneligible',
    checks: { rows: [{ kind: 'weekly-cup-manifest', reason: 'manifestNotOpen', admission: 'locked' }] } })
  put([{ ...lifecycle(), state: { ...newCupLifecycle(first), writers: [{ token: 'a'.repeat(32), week: first, purpose: 'score' }] } }])
  const writer = await migration.plan(undefined, phase)
  expect(writer?.diagnostics).toMatchObject({ checks: { rows: [{ lifecycle: { writers: [{ week: first, purpose: 'score' }] } }] } })
  expect(JSON.stringify(writer?.diagnostics)).not.toContain('a'.repeat(32))
  expect(JSON.stringify(row?.diagnostics)).not.toContain('manifest-etag')
  put(originalRows())
  now = first * day
  expect((await migration.plan(undefined, phase))?.diagnostics).toMatchObject({ reason: 'calendarUnsafe', checks: { activationTooClose: true } })
  now = first * day - day
  playerHits.mockResolvedValueOnce({ resources: ['private-player-identifier'] })
  const activity = await migration.plan(undefined, phase)
  expect(activity?.diagnostics).toMatchObject({ reason: 'competitionActivity', checks: { players: true, scores: false } })
  expect(JSON.stringify(activity?.diagnostics)).not.toContain('private-player-identifier')
  expect(batch).not.toHaveBeenCalled()
})

it('preserves the early-advanced legacy Cup and resets the next nominal week only before its effective start', async () => {
  const previousWeek = 20808
  const previous = cupWeekPartition(previousWeek)
  const active = { ...manifest(previousWeek), admission: 'locked' }
  const adjustment = {
    week: previousWeek, revision: String(active.revision),
    startsAt: Date.parse('2026-12-14T04:59:42.366Z'), endsAt: Date.parse('2026-12-21T00:00:00Z'),
  }
  partitions.set(previous, [active, lifecycle(previousWeek)])
  vi.mocked(readCupLifecycle).mockImplementation(async (_config, week) => week === WEEKLY_CUP_START
    ? { etag: 'calendar', state: { ...newCupLifecycle(week), calendarAdjustments: [adjustment] } }
    : week === previousWeek ? { etag: 'active', state: newCupLifecycle(week) } : undefined)
  now = Date.parse('2026-12-17T16:00:00Z')
  expect(first).toBe(20815)
  const skipped = requireFixture(await migration.plan(undefined, phase))
  expect(skipped).toMatchObject({ next: previous, operations: 0, counts: { blockedWeeks: 0 } })
  const reset = requireFixture(await migration.plan(skipped.next, phase))
  expect(reset).toMatchObject({ next: partition, operations: 3, counts: { blockedWeeks: 0 } })
  now = adjustment.endsAt - 300_000
  const blocked = requireFixture(await migration.plan(skipped.next, phase))
  expect(blocked.diagnostics).toMatchObject({ reason: 'calendarUnsafe',
    checks: { effectiveEpochStartUtc: '2026-12-21T00:00:00.000Z', activationTooClose: true } })
  await expect(migration.apply(reset, phase)).rejects.toMatchObject({ status: 409 })
  expect(partitions.get(previous)).toEqual([active, lifecycle(previousWeek)])
  expect(batch).not.toHaveBeenCalled()
})

it('retires the reset after recorded cutover validation without touching legacy rows', async () => {
  vi.mocked(readDedicatedCupCutover).mockResolvedValueOnce({} as NonNullable<Awaited<ReturnType<typeof readDedicatedCupCutover>>>)
  await expect(migration.plan(undefined, phase)).rejects.toMatchObject({ status: 410 })
  expect(batch).not.toHaveBeenCalled()
})
