import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { afterEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { rewardHandler } from '../../src/progression/rewardRoutes.js'
import { gameUser } from '../../src/auth/auth.js'
import { getConfig } from '../../src/infrastructure/config.js'
import { HttpError } from '../../src/http/http.js'
import { reconcilePodiumCandidates } from '../../src/cups/cupPodium.js'
import { recordWeeklyCupEntitlement, reconcileRewardEntitlements } from '../../src/progression/repository.js'
import { weeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('../../src/cups/cupPodium.js', () => ({ reconcilePodiumCandidates: vi.fn() }))
vi.mock('../../src/progression/repository.js', () => ({ recordWeeklyCupEntitlement: vi.fn(), reconcileRewardEntitlements: vi.fn(), inspectRewardIntegrity: vi.fn() }))
afterEach(() => { vi.unstubAllEnvs(); vi.resetAllMocks(); vi.useRealTimers() })
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (body: unknown) => ({ method: 'POST', headers: new Headers(), text: async () => JSON.stringify(body) }) as unknown as HttpRequest

it('acknowledges legacy private submissions without creating participation entitlements', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.useFakeTimers()
  const completedAt = Date.UTC(2026, 10, 30)
  const now = completedAt + 14 * 86400000
  vi.setSystemTime(now)
  const week = weeklyCupId(completedAt)
  const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockResolvedValue('111')
  const run = { board: 'weekly-v1', week, difficulty: 'hard', car: 'red', rounds: Array.from({ length: 3 }, () => ({ points: 10, timeMs: 20000 })) }
  const payload = { run, completedAt, userId: '222', outfitId: 'red:other' }
  expect((await rewardHandler('accept')(request(payload), context)).jsonBody).toEqual({ accepted: true, retired: true })
  expect(recordWeeklyCupEntitlement).not.toHaveBeenCalled()
  expect((await rewardHandler('accept')(request({ ...payload, completedAt: now }), context)).status).toBe(400)
  expect((await rewardHandler('accept')(request({ ...payload, run: { ...run, rounds: [] } }), context)).status).toBe(400)
  expect(recordWeeklyCupEntitlement).not.toHaveBeenCalled()
})

it('does not touch the ledger while the cloud feature is disabled', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'false')
  expect((await rewardHandler('accept')(request({}), context)).status).toBe(503)
  expect((await rewardHandler('reconcile')(request({}), context)).status).toBe(503)
  expect(gameUser).not.toHaveBeenCalled()
  expect(recordWeeklyCupEntitlement).not.toHaveBeenCalled()
  expect(reconcileRewardEntitlements).not.toHaveBeenCalled()
})

it('reports bounded reconciliation timings without changing reward results or CORS', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  const origin = 'https://game.example'
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', origin)
  const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockResolvedValue('111')
  vi.mocked(reconcilePodiumCandidates).mockResolvedValue({ recovered: 2, finalizingWeeks: [], more: false })
  const integrity: Awaited<ReturnType<typeof reconcileRewardEntitlements>> = {
    recovered: 1, failed: 0, sampled: 0, complete: true, pending: 0, pendingMore: false,
    audited: false, missingReceipts: null, missingOutfits: null, inventoryRevision: 4,
    currentQuestEntitlements: 0, completedSeasonal: 0, recent: [],
  }
  vi.mocked(reconcileRewardEntitlements).mockResolvedValue(integrity)
  const req = { method: 'POST', headers: new Headers({ origin }) } as HttpRequest
  const result = await rewardHandler('reconcile')(req, context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toEqual({ ...integrity, recovered: 3 })
  const headers = new Headers(result.headers)
  expect(headers.get('Access-Control-Allow-Origin')).toBe(origin)
  expect(headers.get('Access-Control-Expose-Headers')).toBe('Server-Timing')
  expect(headers.get('Server-Timing')).toMatch(/^reward-auth;dur=\d+, reward-podium;dur=\d+, reward-entitlements;dur=\d+, reward-total;dur=\d+$/)
  expect(vi.mocked(reconcilePodiumCandidates).mock.invocationCallOrder[0]).toBeLessThan(requireFixture(vi.mocked(reconcileRewardEntitlements).mock.invocationCallOrder[0]))
})


it('reconciles other entitlements when podium settlement fails and preserves its retryable response', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockResolvedValue('111')
  vi.mocked(reconcilePodiumCandidates).mockRejectedValue(new HttpError(409, 'Weekly standings are being finalized. Try again shortly.'))
  vi.mocked(reconcileRewardEntitlements).mockResolvedValue({
    recovered: 1, failed: 0, sampled: 0, complete: true, pending: 0, pendingMore: false,
    audited: false, missingReceipts: null, missingOutfits: null, inventoryRevision: 4,
    currentQuestEntitlements: 0, completedSeasonal: 0, recent: [],
  })

  const result = await rewardHandler('reconcile')(request({}), context)

  expect(reconcileRewardEntitlements).toHaveBeenCalledWith(config, '111', expect.any(Number))
  expect(result.status).toBe(409)
  expect(result.jsonBody).toEqual({ error: 'Weekly standings are being finalized. Try again shortly.' })
})

it('keeps a retryable entitlement error observable after attempting podium reconciliation', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' }
  vi.mocked(getConfig).mockReturnValue(config)
  vi.mocked(gameUser).mockResolvedValue('111')
  vi.mocked(reconcilePodiumCandidates).mockResolvedValue({ recovered: 0, finalizingWeeks: [], more: false })
  vi.mocked(reconcileRewardEntitlements).mockRejectedValue(new HttpError(409, 'Initialize your inventory first.'))

  const result = await rewardHandler('reconcile')(request({}), context)

  expect(reconcilePodiumCandidates).toHaveBeenCalled()
  expect(result.status).toBe(409)
  expect(result.jsonBody).toEqual({ error: 'Initialize your inventory first.' })
})

it('identifies an exhausted inventory write without disclosing database details', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  const origin = 'https://game.example'
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', origin)
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' })
  vi.mocked(gameUser).mockResolvedValue('111')
  const { RewardFailure } = await import('../../src/progression/rewardFailure.js')
  vi.mocked(reconcilePodiumCandidates).mockRejectedValue(new RewardFailure('inventory', new Error('private account info')))
  const result = await rewardHandler('reconcile')({ method: 'POST', headers: new Headers({ origin }) } as HttpRequest, context)
  expect(result.status).toBe(503)
  const headers = new Headers(result.headers)
  expect(headers.get('X-TrackForge-Reward-Stage')).toBe('inventory')
  expect(headers.get('Access-Control-Expose-Headers')).toBe('X-TrackForge-Reward-Stage')
  expect(JSON.stringify(result)).not.toContain('private account info')
})

it('logs the failing application frame and database codes without raw exceptions or player data', async () => {
  const { rewardFailureDetails, RewardFailure } = await import('../../src/progression/rewardFailure.js')
  const cause = Object.assign(new Error('private account info'), { code: 400, substatus: 1004 })
  cause.stack = 'Error: private account info\n    at query (/private/node_modules/cosmos/index.js:1:2)\n    at readPodiumCounts (/private/dist/apps/api/src/cups/cupPodium.js:44:7)'
  const details = rewardFailureDetails(new RewardFailure('standings', cause))
  expect(details).toMatchObject({ stage: 'standings', status: 400, substatus: 1004, source: 'apps/api/src/cups/cupPodium.js:44:7' })
  expect(JSON.stringify(details)).not.toContain('private')
  expect(rewardFailureDetails(new Error('Invalid Cup result.')).reason).toBe('Invalid Cup result.')
})

it('reports finalizing Cup weeks without hiding recovered rewards or failing account reconciliation', async () => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(getConfig).mockReturnValue({ cosmosEndpoint: 'https://example.com/', databaseId: 'trackforge-prod', googleClientId: 'test' })
  vi.mocked(gameUser).mockResolvedValue('111')
  const week = weeklyCupId(Date.UTC(2026, 10, 30))
  vi.mocked(reconcilePodiumCandidates).mockResolvedValue({ recovered: 2, finalizingWeeks: [week], more: true })
  vi.mocked(reconcileRewardEntitlements).mockResolvedValue({
    recovered: 1, failed: 0, sampled: 0, complete: true, pending: 0, pendingMore: false,
    audited: false, missingReceipts: null, missingOutfits: null, inventoryRevision: 4,
    currentQuestEntitlements: 0, completedSeasonal: 0, recent: [],
  })
  expect(await rewardHandler('reconcile')(request({}), context)).toMatchObject({
    status: 200, jsonBody: { recovered: 3, cupFinalization: { weeks: [week], more: true } },
  })
})
