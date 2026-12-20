import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FORGE_PASS, forgeSpinSourceId } from '../../../../src/domain/progression/forgePass.js'
import { createPaintInventory, paintTotal } from '../../../../src/domain/progression/carPaint.js'
import type { PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { emptyDriverProgress } from '../../src/progression/driverProgress.js'
import { createProgress } from '../../src/progression/progress.js'
import { startRehearsal, readRehearsal, changeRehearsal, closeRehearsal } from '../../src/progression/rehearsalStore.js'

const fake = vi.hoisted(() => ({
  rows: new Map<string, Record<string, unknown>>(),
  live: undefined as unknown,
  deleted: false,
  etag: 0,
  failOnce: false,
}))

vi.mock('../../src/progression/repository.js', () => ({
  readProgress: async () => structuredClone(fake.live),
}))
vi.mock('../../src/account/accountDeletionStore.js', () => ({
  requireAccountNotDeleting: async () => { if (fake.deleted) throw new Error('Account deleted.') },
}))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: () => ({ item: (id: string) => ({
    read: async () => ({ resource: structuredClone(fake.rows.get(id)) }),
  }) }),
}))
type FakeRow = Record<string, unknown>
interface FakeOperation {
  operationType: string
  id?: string
  ifMatch?: string
  resourceBody?: {
    id?: string
    condition?: string
    operations?: { op: string; path: string; value?: unknown }[]
  }
}

function applyPatch(rows: Map<string, FakeRow>, operation: FakeOperation): boolean {
  const row = rows.get(operation.id ?? '')
  const body = operation.resourceBody
  if (!row || !body) return false
  if (operation.ifMatch && row._etag !== operation.ifMatch) return false
  if (!body.condition?.includes(JSON.stringify(row.runId))) return false
  const revision = (row.progress as { revision: number }).revision
  if (!body.condition.includes(`c.progress.revision = ${revision}`)) return false
  if (body.condition.includes('GetCurrentTimestamp()') && Number(row.expiresAt) <= Date.now()) return false
  for (const patch of body.operations ?? []) {
    const key = patch.path.slice(1)
    if (patch.op === 'remove') delete row[key]
    else row[key] = structuredClone(patch.value)
  }
  row._etag = String(++fake.etag)
  return true
}

function applyOperation(rows: Map<string, FakeRow>, operation: FakeOperation): boolean {
  const body = operation.resourceBody
  switch (operation.operationType) {
    case 'Create':
      if (!body?.id || rows.has(body.id)) return false
      rows.set(body.id, { ...body, _etag: String(++fake.etag) })
      return true
    case 'Delete': {
      const row = rows.get(operation.id ?? '')
      if (!row || operation.ifMatch && row._etag !== operation.ifMatch) return false
      rows.delete(operation.id ?? '')
      return true
    }
    case 'Patch': return applyPatch(rows, operation)
    default: throw new Error('Unexpected operation.')
  }
}

vi.mock('../../src/infrastructure/playerOwnerBatch.js', () => ({
  writePlayerOwnerBatch: async (_config: unknown, _userId: string, operations: FakeOperation[]) => {
    if (fake.deleted) return false
    if (fake.failOnce) { fake.failOnce = false; return false }
    const rows = structuredClone(fake.rows)
    if (!operations.every(operation => applyOperation(rows, operation))) return false
    fake.rows = rows
    return true
  },
}))

const config = {} as Parameters<typeof startRehearsal>[0]
const user = '12345'
const now = FORGE_PASS.startsAt - 7 * 86_400_000

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(now)
  fake.rows.clear()
  fake.deleted = false
  fake.failOnce = false
  fake.etag = 0
  const live = createProgress(user, now)
  const inventory = createPaintInventory(3)
  fake.live = { ...live, ledger: { ...live.ledger, inventory, balance: paintTotal(inventory) } }
})
afterEach(() => vi.useRealTimers())

describe('season rehearsal store', () => {
  it('resumes one run and preserves live ownership and wallet without live progress', async () => {
    const live = structuredClone(fake.live)
    const [first, second] = await Promise.all([
      startRehearsal(config, user, now), startRehearsal(config, user, now),
    ])
    expect(first.runId).toBe(second.runId)
    expect(first.expiresAt).toBe(FORGE_PASS.startsAt)
    expect(first.progress.ledger.inventory).toEqual((live as ReturnType<typeof createProgress>).ledger.inventory)
    expect(first.progress.ledger.daily.counts).toEqual({ build: 0, finish: 0, win: 0, multiplayer: 0, ghost: 0 })
    expect(first.progress.forgePass?.seasonId).toBe(FORGE_PASS.id)
    expect(first.transactions).toEqual([])
    expect(fake.live).toEqual(live)
    expect([...fake.rows.values()].filter(row => row.kind === 'reward-provenance')).toEqual(
      expect.arrayContaining([expect.objectContaining({ isTest: true, testRunId: first.runId })]),
    )
  })

  it('retains earned driver reactions while clearing live race receipts', async () => {
    const live = fake.live as ReturnType<typeof createProgress>
    fake.live = { ...live, driverProgress: { ...emptyDriverProgress(), totalXp: 1234, legacyReactionLevel: 3,
      receipts: [{ raceId: 'old', xp: 1, newStars: 0, totalXp: 1234 }] } }
    const run = await startRehearsal(config, user, now)
    expect(run.progress.driverProgress).toMatchObject({ totalXp: 1234, legacyReactionLevel: 3, receipts: [] })
    expect((fake.live as ReturnType<typeof createProgress>).driverProgress?.receipts).toHaveLength(1)
  })

  it('retries conditional changes and records paint grants only in test scope', async () => {
    const run = await startRehearsal(config, user, now)
    const sourceId = forgeSpinSourceId({ seasonId: FORGE_PASS.id, day: 2, lane: 'free' })
    const transaction: PaintTransaction = { id: `paint:${sourceId}`, kind: 'paint-transaction', schemaVersion: 1,
      economyVersion: 1, sequence: 1, timestamp: now, type: 'live-event-reward', sourceId, delta: { rose: 1 } }
    fake.failOnce = true
    const changed = await changeRehearsal(config, user, run.runId, current => {
      const inventory = { ...current.progress.ledger.inventory, rose: current.progress.ledger.inventory.rose + 1 }
      return { ...current, transactions: [...current.transactions, transaction], progress: { ...current.progress,
        ledger: { ...current.progress.ledger, inventory, balance: paintTotal(inventory) } } }
    }, now)
    expect(changed.progress.revision).toBe(run.progress.revision + 1)
    expect(changed.transactions).toEqual([transaction])
    expect((await readRehearsal(config, user, run.runId, now)).transactions).toEqual([transaction])
    const grant = [...fake.rows.values()].find(row => row.sourceId === sourceId)
    expect(grant).toMatchObject({ isTest: true, testRunId: run.runId, seasonId: FORGE_PASS.id,
      sourceType: 'season-pass', items: [{ kind: 'paint', rewardId: 'rose', quantity: 1 }] })
    expect([...fake.rows.keys()].some(id => id.startsWith('paint:'))).toBe(false)
    expect((fake.live as ReturnType<typeof createProgress>).ledger.inventory.rose).toBe(3)
    await expect(changeRehearsal(config, user, run.runId, current => ({ ...current, transactions: [] }), now))
      .rejects.toThrow('receipts cannot be changed')
  })

  it('rejects changed identity, overwritten receipts and old generations', async () => {
    const run = await startRehearsal(config, user, now)
    await expect(changeRehearsal(config, user, run.runId, current => ({ ...current, expiresAt: now }), now))
      .rejects.toThrow('identity')
    await closeRehearsal(config, user, run.runId, now)
    const replacement = await startRehearsal(config, user, now)
    expect(replacement.runId).not.toBe(run.runId)
    await expect(readRehearsal(config, user, run.runId, now)).rejects.toThrow()
    await expect(closeRehearsal(config, user, run.runId, now)).rejects.toThrow()
    expect((await readRehearsal(config, user, replacement.runId, now)).runId).toBe(replacement.runId)
  })

  it('rejects stale revisions in the database fence', async () => {
    const run = await startRehearsal(config, user, now)
    expect(applyPatch(fake.rows, { operationType: 'Patch', id: run.id, resourceBody: {
      condition: `FROM c WHERE c.runId = ${JSON.stringify(run.runId)} AND c.progress.revision = 0`,
      operations: [{ op: 'set', path: '/ttl', value: 1 }],
    } })).toBe(false)
  })

  it('rejects production pass data in the rehearsal overlay', async () => {
    const run = await startRehearsal(config, user, now)
    await expect(changeRehearsal(config, user, run.runId, current => ({
      ...current, progress: { ...current.progress, forgePass: { seasonId: FORGE_PASS.id, days: [], spins: [] } },
    }), now)).rejects.toThrow('Invalid season rehearsal data')
    expect((await readRehearsal(config, user, run.runId, now)).progress.forgePass?.rehearsal).toBeDefined()
  })

  it('denies reads and writes at launch and rejects writes during deletion', async () => {
    const run = await startRehearsal(config, user, now)
    fake.deleted = true
    await expect(readRehearsal(config, user, run.runId, now)).rejects.toThrow('deleted')
    await expect(changeRehearsal(config, user, run.runId, current => ({
      ...current, progress: { ...current.progress, ownedOutfits: [...current.progress.ownedOutfits, 'test'] },
    }), now)).rejects.toThrow()
    fake.deleted = false
    vi.setSystemTime(FORGE_PASS.startsAt)
    await expect(readRehearsal(config, user, run.runId, now)).rejects.toThrow()
    await expect(changeRehearsal(config, user, run.runId, current => current, now)).rejects.toThrow()
    await expect(startRehearsal(config, user, now)).rejects.toThrow()
    await closeRehearsal(config, user, run.runId, FORGE_PASS.startsAt)
  })
})
