import { HttpRequest, InvocationContext } from '@azure/functions'
import { ADMIN_ORIGIN } from '../../../src/admin/adminIdentity.js'
import { adminCupDraftHandler } from '../../../src/admin/cups/adminCupDraftRoutes.js'
import { cupDraftRevision, type CupDraft, readCupDraft } from '../../../src/admin/cups/adminCupDrafts.js'
import { adminOptimization, enqueueOptimization, removeOptimization, resumeOptimizations } from '../../../src/admin/cups/cupOptimization.js'
import { runLineWorker } from '../../../src/admin/cups/cupLineWorker.js'
import { emptyLineQuality } from '../../../../../src/domain/race/lineQuality.js'
import type { SqlQuerySpec } from '@azure/cosmos'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { retryLineJob, runLineJob, startLineJob } from '../../../src/admin/cups/cupLineJobs.js'
import { createLineStore, type LineJobKey } from '../../../src/admin/cups/cupLineStore.js'
import { HttpError } from '../../../src/http/http.js'
import { getConfig } from '../../../src/infrastructure/config.js'

const cosmos = vi.hoisted(() => ({
  item: vi.fn(),
  create: vi.fn(),
  query: vi.fn(),
  patch: vi.fn(),
  read: vi.fn(),
  delete: vi.fn(),
}))

vi.mock('../../../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: () => ({ item: cosmos.item, items: { create: cosmos.create, query: cosmos.query } }),
}))
vi.mock('../../../src/admin/adminIdentity.js', async original => ({
  ...await original<typeof import('../../../src/admin/adminIdentity.js')>(), authorizeModerator: vi.fn(),
}))
vi.mock('../../../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('../../../src/infrastructure/monitoredFunctions.js', async original => ({
  ...await original<typeof import('../../../src/infrastructure/monitoredFunctions.js')>(), registerHttp: vi.fn(),
}))

type FakeRow = Record<string, unknown> & LineJobKey & {
  id: string
  userId: string
  kind: string
  expiresAt: number
  ttl: number
  availableAt: number | null
}
type FakePatch = { condition: string; operations: { op: string; path: string; value: unknown }[] }

const partition = 'admin-cup-lines-v1'
const config = { cosmosEndpoint: 'https://test.invalid', databaseId: 'test', googleClientId: 'test' }
const key = { draftId: 'a'.repeat(64), round: 0, engineVersion: 'v1' }
const progress = { evaluated: 10 }
const result = { checkpoint: 'compressed-checkpoint', progress, done: false }
const finished = { ...result, done: true }
const epoch = Date.UTC(2027, 0, 10)
const day = 86_400_000
const lease = 90_000
const cooldown = 15_000
const store = createLineStore<{ evaluated: number; note?: string }>(config, () => Date.now())
const rows = new Map<string, FakeRow>()
let etag = 0
let serverOffset = 0

function fakeQuery(spec: SqlQuerySpec, options: { partitionKey: string }) {
  expect(options.partitionKey).toBe(partition)
  const params = new Map(spec.parameters?.map(parameter => [parameter.name, parameter.value]))
  const now = Number(params.get('@now'))
  const matching = [...rows.values()].filter(row => row.kind === params.get('@kind') && row.expiresAt > now)
  if (spec.query.startsWith('SELECT TOP 1 c.status, c.attempts, c.availableAt, c.progress FROM c')) {
    const resources = matching.filter(row => row.id === params.get('@id')).map(({ status, attempts, availableAt, progress }) =>
      progress === undefined ? { status, attempts, availableAt } : { status, attempts, availableAt, progress })
    return { resources }
  }
  expect(spec.query).toContain('SELECT TOP 2 c.draftId, c.round, c.engineVersion FROM c')
  expect(spec.query).toContain('c.engineVersion = @engineVersion')
  expect(spec.query).toContain('c.status IN ("queued", "running")')
  expect(spec.query).toContain('IS_NUMBER(c.availableAt) AND c.availableAt <= @now')
  expect(spec.query).toContain('c.expiresAt > @now')
  const resources = matching.filter(row => row.engineVersion === params.get('@engineVersion') && row.availableAt !== null && row.availableAt <= now)
    .sort((left, right) => Number(left.availableAt) - Number(right.availableAt))
    .slice(0, 2).map(({ draftId, round, engineVersion }) => ({ draftId, round, engineVersion }))
  return { resources }
}

function fakePatch(id: string, body: FakePatch) {
  const row = rows.get(id)
  if (!row) throw { code: 404 }
  const now = Date.now() + serverOffset
  const stale = body.condition.includes('c._etag = ') && !body.condition.includes(JSON.stringify(row._etag))
  const expired = body.condition.includes('c.expiresAt > GetCurrentTimestamp()') && row.expiresAt <= now
  const leaseExpired = body.condition.includes('c.availableAt > GetCurrentTimestamp()') && Number(row.availableAt) <= now
  const notDue = body.condition.includes('c.availableAt <= GetCurrentTimestamp()') && Number(row.availableAt) > now
  if (stale || expired || leaseExpired || notDue) throw { code: 412 }
  for (const operation of body.operations) {
    expect(operation.op).toBe('set')
    row[operation.path.slice(1)] = structuredClone(operation.value)
  }
  row._etag = `etag-${++etag}`
  return { etag: row._etag }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(epoch)
  vi.resetAllMocks()
  rows.clear()
  serverOffset = 0
  cosmos.item.mockImplementation((id: string, userId: string) => {
    expect(userId).toBe(partition)
    return {
      patch: (body: FakePatch) => cosmos.patch(id, body),
      read: () => cosmos.read(id),
      delete: () => cosmos.delete(id),
    }
  })
  cosmos.create.mockImplementation(async (row: FakeRow) => {
    expect(row.userId).toBe(partition)
    if (rows.has(row.id)) throw { code: 409 }
    rows.set(row.id, { ...row, _etag: `etag-${++etag}` })
  })
  cosmos.query.mockImplementation((...args: Parameters<typeof fakeQuery>) => ({ fetchAll: async () => fakeQuery(...args) }))
  cosmos.patch.mockImplementation(async (...args: Parameters<typeof fakePatch>) => fakePatch(...args))
  cosmos.read.mockImplementation(async (id: string) => ({ resource: structuredClone(rows.get(id)) }))
  cosmos.delete.mockImplementation(async (id: string) => { if (!rows.delete(id)) throw { code: 404 } })
})

afterEach(() => vi.useRealTimers())

it('enqueues one durable row per draft, round and engine and projects only the first two due identifiers', async () => {
  const second = { ...key, round: 1 }
  const third = { ...key, draftId: 'b'.repeat(64) }
  const previousVersion = { ...key, engineVersion: 'v0' }
  await startLineJob(store, previousVersion)
  await expect(Promise.all([startLineJob(store, key), startLineJob(store, key)])).resolves.toEqual([
    { status: 'queued', attempts: 0, availableAt: epoch }, { status: 'queued', attempts: 0, availableAt: epoch },
  ])
  vi.setSystemTime(epoch + 1000)
  await startLineJob(store, second)
  vi.setSystemTime(epoch + 2000)
  await startLineJob(store, third)

  expect(rows.size).toBe(4)
  expect(await store.due(key.engineVersion)).toEqual([key, second])
  expect(await store.due(previousVersion.engineVersion)).toEqual([previousVersion])
  expect(cosmos.read).not.toHaveBeenCalled()
})

it('allows one concurrent worker, exposes lightweight progress and resumes the checkpoint', async () => {
  await startLineJob(store, key)
  const first = Promise.withResolvers<typeof result>()
  const entered = Promise.withResolvers<void>()
  const work = vi.fn(async () => { entered.resolve(); return first.promise })
  const one = runLineJob(store, key, work)
  const two = runLineJob(store, key, work)

  await entered.promise
  cosmos.read.mockClear()
  expect(await startLineJob(store, key)).toEqual({ status: 'running', attempts: 1, availableAt: epoch + lease })
  expect(await store.summary(key)).toEqual({ status: 'running', attempts: 1, availableAt: epoch + lease })
  expect(await store.due(key.engineVersion)).toEqual([])
  expect(cosmos.read).not.toHaveBeenCalled()

  first.resolve(result)
  await Promise.all([one, two])
  expect(work).toHaveBeenCalledTimes(1)
  const next = vi.fn(async () => finished)
  await runLineJob(store, key, next)
  expect(next).toHaveBeenCalledWith({ key, checkpoint: result.checkpoint })
  expect(await startLineJob(store, key)).toEqual({ status: 'complete', attempts: 0, availableAt: null, progress })
  expect(await store.due(key.engineVersion)).toEqual([])
  expect(await store.checkpoint(key)).toBe(result.checkpoint)
})

it('preserves progress during cooldown and after the second failure until explicitly retried', async () => {
  await startLineJob(store, key)
  await runLineJob(store, key, async () => result)
  const work = vi.fn(async () => { throw new Error('Worker unavailable') })

  await expect(runLineJob(store, key, work)).rejects.toThrow('Worker unavailable')
  expect(await store.summary(key)).toEqual({ status: 'queued', attempts: 1, availableAt: epoch + cooldown, progress })
  expect(await store.due(key.engineVersion)).toEqual([])
  await runLineJob(store, key, work)
  expect(work).toHaveBeenCalledTimes(1)
  vi.setSystemTime(epoch + cooldown)
  expect(await store.due(key.engineVersion)).toEqual([key])
  await expect(runLineJob(store, key, work)).rejects.toThrow('Worker unavailable')
  expect(await startLineJob(store, key)).toEqual({ status: 'failed', attempts: 2, availableAt: null, progress })
  expect(await store.due(key.engineVersion)).toEqual([])
  expect(await store.checkpoint(key)).toBe(result.checkpoint)

  expect(await retryLineJob(store, key)).toEqual({ status: 'queued', attempts: 0, availableAt: epoch + cooldown, progress })
  const recovered = vi.fn(async () => finished)
  await runLineJob(store, key, recovered)
  expect(recovered).toHaveBeenCalledWith({ key, checkpoint: result.checkpoint })
})

it('fences a worker if its request reaches Cosmos after the lease expired', async () => {
  await startLineJob(store, key)
  await runLineJob(store, key, async () => {
    serverOffset = lease
    return finished
  })
  expect(await store.summary(key)).toEqual({ status: 'running', attempts: 1, availableAt: epoch + lease })
  expect(await store.checkpoint(key)).toBeUndefined()
})

it('reclaims interrupted work twice at most and rejects both stale writes', async () => {
  await startLineJob(store, key)
  const first = Promise.withResolvers<typeof finished>()
  const firstEntered = Promise.withResolvers<void>()
  const firstRun = runLineJob(store, key, async () => { firstEntered.resolve(); return first.promise })
  await firstEntered.promise

  vi.setSystemTime(epoch + lease)
  const second = Promise.withResolvers<typeof finished>()
  const secondEntered = Promise.withResolvers<void>()
  const secondRun = runLineJob(store, key, async () => { secondEntered.resolve(); return second.promise })
  await secondEntered.promise

  vi.setSystemTime(epoch + 2 * lease)
  const third = vi.fn(async () => finished)
  await runLineJob(store, key, third)
  expect(third).not.toHaveBeenCalled()
  first.resolve(finished)
  second.resolve(finished)
  await Promise.all([firstRun, secondRun])
  expect(await store.summary(key)).toEqual({ status: 'failed', attempts: 2, availableAt: null })
})

it('does not allow a deleted worker to write over a newly queued job with the same key', async () => {
  await startLineJob(store, key)
  await runLineJob(store, key, async () => {
    await store.remove(key)
    await store.remove(key)
    await startLineJob(store, key)
    return finished
  })
  expect(await store.summary(key)).toEqual({ status: 'queued', attempts: 0, availableAt: epoch })
  expect(await store.checkpoint(key)).toBeUndefined()
})

it.each([
  { ...result, checkpoint: '"'.repeat(800_000) },
  { ...result, progress: { ...progress, note: 'é'.repeat(16_384) } },
])('rejects outputs exceeding serialized storage budgets', async oversized => {
  await startLineJob(store, key)
  await expect(runLineJob(store, key, async () => oversized)).rejects.toThrow('exceeds storage budget')
  expect(await store.summary(key)).toEqual({ status: 'queued', attempts: 1, availableAt: epoch + cooldown })
  expect(await store.checkpoint(key)).toBeUndefined()
})

it('keeps expiration anchored to enqueue, then stops both reading and scheduling an expired job', async () => {
  await startLineJob(store, key)
  vi.setSystemTime(epoch + 29 * day)
  await runLineJob(store, key, async () => result)
  expect(rows.values().next().value).toMatchObject({ expiresAt: epoch + 30 * day, ttl: day / 1000 })
  vi.setSystemTime(epoch + 30 * day)
  expect(await store.due(key.engineVersion)).toEqual([])
  expect(await store.summary(key)).toBeUndefined()
  expect(await store.checkpoint(key)).toBeUndefined()
  const work = vi.fn(async () => finished)
  await runLineJob(store, key, work)
  expect(work).not.toHaveBeenCalled()
})

it('retries a transient store error and runs work once', async () => {
  await startLineJob(store, key)
  cosmos.patch.mockRejectedValueOnce({ code: 429, retryAfterInMs: 20 })
  const work = vi.fn(async () => finished)
  const run = runLineJob(store, key, work)
  await vi.advanceTimersByTimeAsync(20)
  await run
  expect(work).toHaveBeenCalledTimes(1)
  expect(await store.summary(key)).toEqual({ status: 'complete', attempts: 0, availableAt: null, progress })
})

it('does not retry a transient commit after the lease has elapsed', async () => {
  await startLineJob(store, key)
  const entered = Promise.withResolvers<void>()
  const workResult = Promise.withResolvers<typeof finished>()
  const run = runLineJob(store, key, async () => { entered.resolve(); return workResult.promise })
  await entered.promise
  vi.setSystemTime(epoch + lease - 10)
  cosmos.patch.mockRejectedValueOnce({ code: 429, retryAfterInMs: 20 })
  workResult.resolve(finished)
  await vi.advanceTimersByTimeAsync(20)
  await run
  expect(cosmos.patch).toHaveBeenCalledTimes(2)
  expect(await store.checkpoint(key)).toBeUndefined()
})

vi.mock('../../../src/admin/cups/adminCupDrafts.js', async original => ({
  ...await original<typeof import('../../../src/admin/cups/adminCupDrafts.js')>(), readCupDraft: vi.fn(),
}))
vi.mock('../../../src/admin/cups/cupLineWorker.js', () => ({
  lineEngineVersion: async () => 'v1', runLineWorker: vi.fn(),
  lineWork: (draft: CupDraft, round: number, checkpoint: string, exportBest: boolean) =>
    ({ round, checkpoint, exportBest, car: draft.definition.car, content: draft.tracks[round]?.content }),
}))

function exampleDraft(title: string, car: 'red' | 'blue' = 'red'): CupDraft {
  const tracks = ['Race', 'Drift'].map(name => ({ name, content: name, revision: name }))
  const definition = { kind: 'special' as const, date: '2027-01-04', id: 'test', title, car,
    trackIds: ['race', 'drift'], calibration: { raceMicros: 8_000_000, driftPoints: 750, driftSeconds: 45 } }
  return { id: cupDraftRevision(definition, tracks), userId: 'admin-cup-drafts-v1', kind: 'admin-cup-draft',
    state: 'draft', definition, createdAt: epoch, ttl: -1, tracks }
}

it('finishes saved rounds without a browser and only reuses results for identical physics and courses', async () => {
  const draft = exampleDraft('Original')
  const context = new InvocationContext()
  vi.mocked(readCupDraft).mockResolvedValue(draft)
  vi.mocked(runLineWorker).mockImplementation(async ({ checkpoint, round, exportBest }) => {
    if (exportBest) return { kind: 'export', best: { timeMicros: 10 } }
    const completed = checkpoint ? 2000 : 192
    const quality = { ...emptyLineQuality(), attempts: completed, finishes: completed }
    const convergence = { lastGainAttempt: 1, recentAttempts: 32, recentGain: 0 }
    return { kind: 'batch', checkpoint: `saved-${round}`, done: !!checkpoint,
      progress: { completed, budget: 2000, best: 10, quality, convergence } }
  })
  await enqueueOptimization(config, draft)
  const body = { id: draft.id, action: 'line-optimize', car: 'blue', checkpoint: 'untrusted' }
  const first = await adminOptimization(config, body, context)
  expect(first).toMatchObject({ rounds: [{ status: 'queued' }, { status: 'queued' }] })
  expect(JSON.stringify(first)).not.toContain('saved-')
  expect(runLineWorker).toHaveBeenCalledWith(expect.objectContaining({ car: 'red', round: 1, checkpoint: undefined }))
  vi.mocked(readCupDraft).mockClear()
  await resumeOptimizations(config, context)
  expect(readCupDraft).toHaveBeenCalledExactlyOnceWith(config, draft.id)
  expect(runLineWorker).toHaveBeenCalledTimes(4)
  expect(runLineWorker).toHaveBeenCalledWith(expect.objectContaining({ content: 'Drift', checkpoint: 'saved-1' }))
  await expect(adminOptimization(config, body, context)).resolves.toMatchObject({
    rounds: [{ status: 'complete' }, { status: 'complete' }],
  })
  expect(runLineWorker).toHaveBeenCalledTimes(4)
  const copy = exampleDraft('Copy')
  await enqueueOptimization(config, copy, draft.id)
  expect(await store.checkpoint({ ...key, draftId: copy.id })).toBe('saved-0')
  const other = exampleDraft('Other', 'blue')
  await enqueueOptimization(config, other, draft.id)
  expect(await store.checkpoint({ ...key, draftId: other.id })).toBeUndefined()
  await removeOptimization(config, copy)
  expect(await store.summary({ ...key, draftId: copy.id })).toBeUndefined()
  await expect(adminOptimization(config, { ...body, action: 'line-export', round: 2 }, context)).rejects.toMatchObject({ status: 400 })
  await expect(adminOptimization(config, { ...body, action: 'line-export', round: 1 }, context)).resolves.toEqual({
    round: 1, draftId: draft.id, best: { timeMicros: 10 },
  })
})

it('reuses a single draft read across multiple pairs of timer batches', async () => {
  const draft = exampleDraft('Timer draft')
  vi.mocked(readCupDraft).mockResolvedValue(draft)
  vi.mocked(runLineWorker).mockImplementation(async ({ checkpoint, round }) => ({
    kind: 'batch', checkpoint: `saved-${round}`, done: Boolean(checkpoint),
    progress: { completed: checkpoint ? 2000 : 192, budget: 2000, best: 10, quality: emptyLineQuality(),
      convergence: { lastGainAttempt: 1, recentAttempts: 32, recentGain: 0 } },
  }))
  await enqueueOptimization(config, draft)
  await resumeOptimizations(config, new InvocationContext())
  expect(runLineWorker).toHaveBeenCalledTimes(4)
  expect(readCupDraft).toHaveBeenCalledExactlyOnceWith(config, draft.id)
})

it('reports a successful draft deletion when cleanup fails and removes the orphan on the next timer invocation', async () => {
  const draft = exampleDraft('Deleted draft')
  const draftRead = vi.fn(async () => ({ resource: draft }))
  const draftDelete = vi.fn(async () => undefined)
  const lineItem = cosmos.item.getMockImplementation()
  cosmos.item.mockImplementation((id: string, userId: string) =>
    userId === draft.userId ? { read: draftRead, delete: draftDelete } : lineItem?.(id, userId))
  vi.mocked(getConfig).mockReturnValue(config)
  const context = new InvocationContext()
  const logError = vi.spyOn(context, 'error').mockImplementation(() => undefined)
  await enqueueOptimization(config, draft)
  cosmos.delete.mockRejectedValueOnce({ code: 403 })
  const request = new HttpRequest({ url: 'https://example.test/api/admin/cup-drafts', method: 'POST',
    headers: { origin: ADMIN_ORIGIN }, body: { string: JSON.stringify({ action: 'delete', id: draft.id, confirmed: draft.id }) } })
  expect((await adminCupDraftHandler(request, context)).status).toBe(204)
  expect(draftRead).toHaveBeenCalledTimes(1)
  expect(draftDelete).toHaveBeenCalledTimes(1)
  expect(logError).toHaveBeenCalledWith('Cup optimization cleanup failed', expect.any(String))

  expect(rows.size).toBe(1)
  vi.mocked(readCupDraft).mockRejectedValue(new HttpError(404, 'Cup draft not found.'))
  await resumeOptimizations(config, context)
  expect(rows.size).toBe(0)
  expect(runLineWorker).not.toHaveBeenCalled()
})
