import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { databaseMigrationHandler, databaseMigrationRoute } from './migrationRoutes.js'
import { getConfig } from './config.js'
import { cosmosContainer } from './cloudCosmos.js'
import { HttpError } from './http.js'
import { applyInboxMigration, discoverNextMigrationAccount, planDigest, planInboxMigration, requireActiveAccount } from './migrations/inboxChallengeOperatorV1.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('./config.js', () => ({ getConfig: vi.fn() }))
vi.mock('./cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
vi.mock('./migrations/inboxChallengeOperatorV1.js', () => ({
  applyInboxMigration: vi.fn(), discoverNextMigrationAccount: vi.fn(), planDigest: vi.fn(),
  planInboxMigration: vi.fn(), requireActiveAccount: vi.fn(),
}))
const approved = 'a'.repeat(64)
const plan = { version: 1 as const, owner: '111', destinations: [], retirements: [], history: [], deferredGroups: 0, retainedHistoricalRows: 0 }
const context = { error: vi.fn(), invocationId: '11111111-1111-1111-1111-111111111111' } as unknown as InvocationContext
const request = (body: unknown, origin?: string) => ({
  method: 'POST', headers: new Headers(origin ? { origin } : {}), text: async () => JSON.stringify(body),
}) as unknown as HttpRequest

beforeEach(() => {
  vi.mocked(cosmosContainer).mockReturnValue({} as ReturnType<typeof cosmosContainer>)
  vi.mocked(discoverNextMigrationAccount).mockResolvedValue('111')
  vi.mocked(requireActiveAccount).mockResolvedValue(undefined)
  vi.mocked(planInboxMigration).mockResolvedValue(plan)
  vi.mocked(planDigest).mockReturnValue(approved)
  vi.mocked(applyInboxMigration).mockResolvedValue({ retired: 0, deleted: 0, created: 0 })
})
afterEach(() => vi.resetAllMocks())

it('registers only a function-key authenticated POST route', () => {
  expect(databaseMigrationRoute).toMatchObject({
    methods: ['POST'], authLevel: 'function', route: 'trackforge/migrations/inbox-challenges-v1', handler: databaseMigrationHandler,
  })
})

it('automatically discovers the next account and never mutates on dry run', async () => {
  const result = await databaseMigrationHandler(request({ mode: 'dry-run', after: '110' }), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ done: false, next: '111', digest: approved, destinations: 0 })
  expect(discoverNextMigrationAccount).toHaveBeenCalledWith(expect.anything(), '110')
  expect(planInboxMigration).toHaveBeenCalledWith(expect.anything(), expect.anything(), '111', expect.any(Function))
  expect(applyInboxMigration).not.toHaveBeenCalled()
})

it('requires an exact current plan digest to apply', async () => {
  expect((await databaseMigrationHandler(request({ mode: 'apply' }), context)).status).toBe(400)
  expect((await databaseMigrationHandler(request({ mode: 'apply', digest: 'b'.repeat(64) }), context)).status).toBe(409)
  expect(applyInboxMigration).not.toHaveBeenCalled()
  expect((await databaseMigrationHandler(request({ mode: 'apply', digest: approved }), context)).status).toBe(200)
  expect(applyInboxMigration).toHaveBeenCalledOnce()
})

it('rejects browser invocation and arbitrary account lists before accessing Cosmos', async () => {
  expect((await databaseMigrationHandler(request({ mode: 'dry-run' }, 'https://example.com'), context)).status).toBe(403)
  expect((await databaseMigrationHandler(request({ mode: 'dry-run', accounts: ['111'] }), context)).status).toBe(400)
  expect(getConfig).not.toHaveBeenCalled()
})

it('skips accounts being deleted and finishes when discovery is exhausted', async () => {
  vi.mocked(requireActiveAccount).mockRejectedValueOnce(new HttpError(410, 'Deleting'))
  expect((await databaseMigrationHandler(request({ mode: 'dry-run' }), context)).jsonBody).toEqual({ done: false, next: '111', skipped: true })
  vi.mocked(discoverNextMigrationAccount).mockResolvedValueOnce(undefined)
  expect((await databaseMigrationHandler(request({ mode: 'dry-run', after: '111' }), context)).jsonBody).toEqual({ done: true })
  expect(planInboxMigration).not.toHaveBeenCalled()
  expect(applyInboxMigration).not.toHaveBeenCalled()
})

it('reports the actual failing phase and Cosmos status without exposing private error details', async () => {
  vi.mocked(discoverNextMigrationAccount).mockRejectedValueOnce(Object.assign(new Error('private account 123 replay content'), {
    code: 400, substatus: 1004, activityId: '22222222-2222-2222-2222-222222222222',
  }))
  const result = await databaseMigrationHandler(request({ mode: 'dry-run' }), context)
  expect(result.status).toBe(503)
  expect(result.jsonBody).toMatchObject({ diagnostic: {
    phase: 'discover-account', status: 400, substatus: 1004, activityId: '22222222-2222-2222-2222-222222222222',
    invocationId: context.invocationId, elapsedMs: expect.any(Number),
  } })
  expect(JSON.stringify(result.jsonBody)).not.toContain('private account')
  expect(JSON.stringify(vi.mocked(context.error).mock.calls)).not.toContain('replay content')
  expect(applyInboxMigration).not.toHaveBeenCalled()
})

it('identifies a failing inner planning phase', async () => {
  vi.mocked(planInboxMigration).mockImplementationOnce(async (_tracks, _players, _owner, phase) => {
    phase?.('verify-signed-courses')
    throw new Error('Corrupted private migration snapshot.')
  })
  const result = await databaseMigrationHandler(request({ mode: 'dry-run' }), context)
  expect(result.status).toBe(503)
  expect(result.jsonBody).toMatchObject({ diagnostic: { phase: 'verify-signed-courses', reason: 'Corrupted private migration snapshot.' } })
  expect(applyInboxMigration).not.toHaveBeenCalled()
})

it('distinguishes SDK iteration errors from HTTP database errors without exposing raw details', async () => {
  vi.mocked(discoverNextMigrationAccount).mockRejectedValueOnce(new TypeError('page.resources is not iterable'))
  const result = await databaseMigrationHandler(request({ mode: 'dry-run' }), context)
  expect(result.status).toBe(503)
  expect(result.jsonBody).toMatchObject({ diagnostic: {
    phase: 'discover-account', errorType: 'TypeError', reason: 'Unexpected empty or non-iterable SDK result.',
  } })
  expect(applyInboxMigration).not.toHaveBeenCalled()
})
