import { expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { adminMigrationHandler, databaseMigrationHandler, databaseMigrationRoute } from '../../src/migrations/migrationRoutes.js'
import { ADMIN_ORIGIN } from '../../src/admin/adminIdentity.js'
import { HttpError } from '../../src/http/http.js'
import type { DatabaseMigration } from '../../src/migrations/migrationContract.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
const context = { error: vi.fn(), invocationId: '11111111-1111-1111-1111-111111111111' } as unknown as InvocationContext
const request = (body: unknown, id = 'test-migration', origin?: string) => ({
  method: 'POST', params: { migrationId: id }, headers: new Headers(origin ? { origin } : {}),
  text: async () => JSON.stringify(body),
}) as unknown as HttpRequest

function fixture() {
  const plan = { next: '111', operations: 1, outcome: 'ready' as const, counts: { pending: 1 }, diagnostics: { reason: 'pending' }, payload: { privateValue: 'private data' } }
  const migration = {
    plan: vi.fn<DatabaseMigration['plan']>().mockResolvedValue(plan),
    apply: vi.fn<DatabaseMigration['apply']>().mockResolvedValue({ applied: 1, counts: { updated: 1 }, diagnostics: { reason: 'updated' } }),
  }
  const registry = new Map<string, DatabaseMigration>([['test-migration', migration]])
  const invoke = (body: unknown, id?: string, origin?: string) => databaseMigrationHandler(request(body, id, origin), context, registry)
  return { plan, migration, invoke, registry }
}

it('registers a function-key authenticated POST route', () => {
  expect(databaseMigrationRoute).toMatchObject({ methods: ['POST'], authLevel: 'function',
    route: 'trackforge/migrations/{migrationId}', handler: databaseMigrationHandler })
})

it('refuses completed and unknown migration IDs without invoking a registered handler', async () => {
  const f = fixture()
  for (const id of ['inbox-challenges-v1', 'track-library-repair-v2', 'track-archives-v1', 'weekly-cup-history-v1']) {
    expect((await f.invoke({ mode: 'dry-run' }, id)).status).toBe(410)
  }
  expect((await f.invoke({ mode: 'dry-run' }, 'unknown')).status).toBe(404)
  expect(f.migration.plan).not.toHaveBeenCalled()
  expect(f.migration.apply).not.toHaveBeenCalled()
})

it('plans without mutations or leaking the private plan, then applies only an exact recomputed digest', async () => {
  const f = fixture()
  const dry = await f.invoke({ mode: 'dry-run' })
  expect(dry.status).toBe(200)
  expect(dry.jsonBody).toMatchObject({ done: false, next: '111', operations: 1, outcome: 'ready', counts: { pending: 1 }, execution: { invocationId: context.invocationId, phases: expect.arrayContaining([{ name: 'validate-plan', elapsedMs: expect.any(Number) }]) } })
  expect(JSON.stringify(dry.jsonBody)).not.toContain('private data')
  expect(f.migration.apply).not.toHaveBeenCalled()
  const digest = (dry.jsonBody as { digest: string }).digest
  expect((await f.invoke({ mode: 'apply' })).status).toBe(400)
  expect((await f.invoke({ mode: 'apply', digest: 'b'.repeat(64) })).status).toBe(409)
  expect((await f.invoke({ mode: 'apply', digest, after: 'different-cursor' })).status).toBe(409)
  expect(f.migration.apply).not.toHaveBeenCalled()
  expect((await f.invoke({ mode: 'apply', digest })).jsonBody).toMatchObject({ done: false, next: '111', applied: 1, counts: { updated: 1 }, diagnostics: { reason: 'updated' }, execution: { phase: 'apply-batch' } })
  expect(f.migration.apply).toHaveBeenCalledOnce()
})

it('rejects changed plan payloads and finishes only when the planner is exhausted', async () => {
  const f = fixture()
  const dry = await f.invoke({ mode: 'dry-run' })
  const digest = (dry.jsonBody as { digest: string }).digest
  f.migration.plan.mockResolvedValueOnce({ ...f.plan, payload: { privateValue: 'changed' } })
  expect((await f.invoke({ mode: 'apply', digest })).status).toBe(409)
  f.migration.plan.mockResolvedValue(undefined)
  expect((await f.invoke({ mode: 'apply', digest })).status).toBe(409)
  expect((await f.invoke({ mode: 'dry-run', after: '111' })).jsonBody).toMatchObject({ done: true, execution: { phase: 'plan-batch' } })
  expect(f.migration.apply).not.toHaveBeenCalled()
})

it('rejects browser requests and arbitrary database operations', async () => {
  const f = fixture()
  expect((await f.invoke({ mode: 'dry-run' }, undefined, 'https://example.com')).status).toBe(403)
  expect((await f.invoke({ mode: 'dry-run', query: 'SELECT * FROM c' })).status).toBe(400)
  expect(f.migration.plan).not.toHaveBeenCalled()
})

it('reports the failing phase and Cosmos status without exposing private details', async () => {
  const f = fixture()
  f.migration.plan.mockImplementationOnce(async (_after, phase) => {
    phase('discover-account')
    throw Object.assign(new Error('private account 123 replay content'), {
      code: 400, substatus: 1004, activityId: '22222222-2222-2222-2222-222222222222',
    })
  })
  const result = await f.invoke({ mode: 'dry-run' })
  expect(result.status).toBe(503)
  expect(result.jsonBody).toMatchObject({ diagnostic: { phase: 'discover-account', status: 400, substatus: 1004,
    activityId: '22222222-2222-2222-2222-222222222222', invocationId: context.invocationId } })
  expect(JSON.stringify(result.jsonBody)).not.toContain('private account')
  expect(f.migration.apply).not.toHaveBeenCalled()
})

it('requires the owner session and approved origin for admin migrations', async () => {
  const f = fixture()
  const deny = vi.fn(async () => { throw new HttpError(403, 'Administrator access required.') })
  const allow = vi.fn(async () => {})
  expect((await adminMigrationHandler(request({ mode: 'dry-run' }, undefined, ADMIN_ORIGIN), context, f.registry, deny)).status).toBe(403)
  expect((await adminMigrationHandler(request({ mode: 'dry-run' }, undefined, 'https://example.com'), context, f.registry, allow)).status).toBe(403)
  expect(allow).not.toHaveBeenCalled()
  expect(f.migration.plan).not.toHaveBeenCalled()
  const dry = await adminMigrationHandler(request({ mode: 'dry-run' }, undefined, ADMIN_ORIGIN), context, f.registry, allow)
  expect(dry.status).toBe(200)
  expect((await adminMigrationHandler(request({ mode: 'apply', digest: 'b'.repeat(64) }, undefined, ADMIN_ORIGIN), context, f.registry, allow)).status).toBe(409)
  expect(f.migration.apply).not.toHaveBeenCalled()
  const digest = (dry.jsonBody as { digest: string }).digest
  expect((await adminMigrationHandler(request({ mode: 'apply', digest }, undefined, ADMIN_ORIGIN), context, f.registry, allow)).status).toBe(200)
  expect(f.migration.apply).toHaveBeenCalledOnce()
})

it('lists the historical Cup migration as retired and refuses owner writes', async () => {
  const allow = vi.fn(async () => {})
  const catalog = { method: 'GET', params: {}, headers: new Headers({ origin: ADMIN_ORIGIN }) } as unknown as HttpRequest
  const result = await adminMigrationHandler(catalog, context, undefined, allow)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ available: ['track-library-audit-v1', 'future-cup-reset-v1'],
    completed: expect.arrayContaining(['weekly-cup-history-v1']) })
  const retired = await adminMigrationHandler(request({ mode: 'apply', digest: 'b'.repeat(64) }, 'weekly-cup-history-v1', ADMIN_ORIGIN), context, undefined, allow)
  expect(retired.status).toBe(410)
})

it('returns reviewed operator diagnostics without leaking private plan payload', async () => {
  const f = fixture()
  f.migration.plan.mockResolvedValueOnce({ ...f.plan, operations: 0, outcome: 'blocked', diagnostics: { reason: 'calendarUnsafe', week: 20808 } })
  const result = await f.invoke({ mode: 'dry-run' })
  expect(result.jsonBody).toMatchObject({ operations: 0, diagnostics: { reason: 'calendarUnsafe', week: 20808 } })
  expect(JSON.stringify(result.jsonBody)).not.toContain('private data')
})

it('rejects contradictory reporting outcomes before invoking the writer', async () => {
  const f = fixture()
  f.migration.plan.mockResolvedValueOnce({ ...f.plan, outcome: 'blocked' })
  expect((await f.invoke({ mode: 'dry-run' })).status).toBe(503)
  expect(f.migration.apply).not.toHaveBeenCalled()
})
