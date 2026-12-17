import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { WEEKLY_CUP_START, weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { gameUser } from '../../src/auth/auth.js'
import { HttpError } from '../../src/http/httpError.js'
import { cosmosPublicContentSafety } from '../../src/moderation/publicContentSafety.js'
import { historicalCupManifest, cupSnapshotRevision } from '../../src/cups/historicalCupManifest.js'
import { readCupManifest } from '../../src/cups/weeklyCupManifestStore.js'
import { withEffectiveCupWindow } from '../../src/cups/cupEffectiveSchedule.js'
import { issueOfficialCupRound, resumeOfficialCupRound, submitOfficialCupRound } from '../../src/cups/cupOrderedAttemptService.js'
import { publicProofStatus, readOfficialAttemptView } from '../../src/cups/cupOfficialAttemptView.js'
import { cupOfficialAttemptHandler } from '../../src/cups/cupOfficialAttemptRoutes.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ gameUser: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ googleClientId: 'test' }) }))
vi.mock('../../src/moderation/publicContentSafety.js', () => ({ creatorSafetyKey: vi.fn(() => 'creator'), cosmosPublicContentSafety: vi.fn() }))
vi.mock('../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))
vi.mock('../../src/cups/cupEffectiveSchedule.js', () => ({ withEffectiveCupWindow: vi.fn() }))
vi.mock('../../src/cups/cupOrderedAttemptService.js', () => ({ issueOfficialCupRound: vi.fn(), resumeOfficialCupRound: vi.fn(),
  restartOfficialCup: vi.fn(), submitOfficialCupRound: vi.fn() }))
vi.mock('../../src/cups/cupOrderedAttemptRetirement.js', () => ({ abandonOfficialCupAttempt: vi.fn() }))
vi.mock('../../src/cups/cupOfficialAttemptView.js', () => ({ publicProofStatus: vi.fn(), readOfficialAttemptView: vi.fn() }))

const context = { error: vi.fn() } as unknown as InvocationContext
const week = WEEKLY_CUP_START + 14
const snapshot = { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING }
const revision = cupSnapshotRevision(snapshot)
const sessionId = '11111111-1111-4111-8111-111111111111'
const base = { protocol: 1, week, revision }
const suspended = vi.fn(async () => false)
function request(body: Record<string, unknown>, method = 'POST') {
  return { method, headers: new Headers(), text: async () => JSON.stringify(body) } as unknown as HttpRequest
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(gameUser).mockResolvedValue('111')
  vi.mocked(readCupManifest).mockResolvedValue({ ...historicalCupManifest(week), snapshot, revision, _etag: '1', admission: 'locked' })
  vi.mocked(withEffectiveCupWindow).mockImplementation(async (_config, selection) => selection)
  vi.mocked(readOfficialAttemptView).mockResolvedValue(null)
  suspended.mockResolvedValue(false)
  vi.mocked(cosmosPublicContentSafety).mockReturnValue({ suspended } as unknown as ReturnType<typeof cosmosPublicContentSafety>)
})
afterEach(() => { vi.unstubAllEnvs() })

it('checks authentication and protocol before inspecting Cup storage', async () => {
  vi.mocked(gameUser).mockRejectedValueOnce(new HttpError(401, 'Sign in'))
  expect((await cupOfficialAttemptHandler(request({ ...base, action: 'read' }), context)).status).toBe(401)
  expect((await cupOfficialAttemptHandler(request({ ...base, protocol: 0, action: 'issue' }), context)).status).toBe(426)
  expect(readCupManifest).not.toHaveBeenCalled()
})

it('rejects client supplied owner, time, setup, and arbitrary session descriptors', async () => {
  for (const extra of [{ userId: '222' }, { timeMs: 1 }, { setup: {} }, { session: {} }]) {
    expect((await cupOfficialAttemptHandler(request({ ...base, action: 'submit', sessionId, raw: '{}', ...extra }), context)).status).toBe(400)
  }
  expect(submitOfficialCupRound).not.toHaveBeenCalled()
  expect(readCupManifest).not.toHaveBeenCalled()
})

it('accepts only an exact verified manifest, never a legacy or bundled fallback', async () => {
  vi.mocked(readCupManifest).mockResolvedValueOnce(undefined)
  expect((await cupOfficialAttemptHandler(request({ ...base, action: 'issue' }), context)).status).toBe(409)
  vi.mocked(readCupManifest).mockResolvedValueOnce({ ...historicalCupManifest(week), _etag: '1' })
  expect((await cupOfficialAttemptHandler(request({ ...base, action: 'issue' }), context)).status).toBe(409)
  expect(issueOfficialCupRound).not.toHaveBeenCalled()
})

it('returns only the authenticated owner view and permits accepted recovery after suspension', async () => {
  suspended.mockResolvedValue(true)
  expect((await cupOfficialAttemptHandler(request({ ...base, action: 'issue' }), context)).status).toBe(403)
  expect(issueOfficialCupRound).not.toHaveBeenCalled()
  const recovered = await cupOfficialAttemptHandler(request({ ...base, action: 'resume' }), context)
  expect(recovered.status).toBe(200)
  expect(recovered.jsonBody).toEqual({ protocol: 1, attempt: null })
  expect(resumeOfficialCupRound).toHaveBeenCalledWith(expect.anything(), { userId: '111', week })
})

it('binds a submitted tape to the authenticated owner and reports durable pending work as 202', async () => {
  vi.mocked(publicProofStatus).mockReturnValue({ sessionId, status: 'pending' })
  const result = await cupOfficialAttemptHandler(request({ ...base, action: 'submit', sessionId, raw: '{}' }), context)
  expect(result.status).toBe(202)
  expect(result.jsonBody).toEqual({ protocol: 1, attempt: null, submission: { sessionId, status: 'pending' } })
  expect(submitOfficialCupRound).toHaveBeenCalledWith(expect.anything(), { userId: '111', week, sessionId, raw: '{}' })
  expect(readCupManifest).toHaveBeenCalledWith(expect.anything(), week, 'Strong')
})

it('binds a round restart to the exact previous session and checks suspension', async () => {
  const result = await cupOfficialAttemptHandler(request({ ...base, action: 'restart-round', sessionId }), context)
  expect(result.status).toBe(200)
  expect(issueOfficialCupRound).toHaveBeenCalledWith(expect.anything(), { userId: '111', week }, expect.any(Function), sessionId)
  suspended.mockResolvedValue(true)
  expect((await cupOfficialAttemptHandler(request({ ...base, action: 'restart-round', sessionId }), context)).status).toBe(403)
  expect(issueOfficialCupRound).toHaveBeenCalledOnce()
})
