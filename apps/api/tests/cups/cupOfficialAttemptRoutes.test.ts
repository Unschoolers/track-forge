import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { WEEKLY_CUP_START, weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js'
import { TUNED_CUP_SCORING, TUNED_CUP_TUNING_REVISION, VERIFIED_CUP_SCORING } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { admitGoogleCupParticipation } from '../../src/auth/guestLink.js'
import { registeredGameUser } from '../../src/auth/auth.js'
import { HttpError } from '../../src/http/httpError.js'
import { cosmosPublicContentSafety } from '../../src/moderation/publicContentSafety.js'
import { historicalCupManifest, cupSnapshotRevision } from '../../src/cups/historicalCupManifest.js'
import { readCupManifest } from '../../src/cups/weeklyCupManifestStore.js'
import { activeCupWeek, withEffectiveCupWindow } from '../../src/cups/cupEffectiveSchedule.js'
import { issueOfficialCupRound, resumeOfficialCupRound, submitOfficialCupRound } from '../../src/cups/cupOrderedAttemptService.js'
import { publicProofStatus, readOfficialAttemptView } from '../../src/cups/cupOfficialAttemptView.js'
import { FIRST_PARTITIONED_CUP_WEEK } from '../../src/cups/cupStorageLocation.js'
import { issuePartitionedCupRound, restartPartitionedCup } from '../../src/cups/cupPartitionAdmission.js'
import { abandonPartitionedCup } from '../../src/cups/cupPartitionOutcome.js'
import { resumePartitionedCupRound, submitPartitionedCupRound } from '../../src/cups/cupPartitionAttemptService.js'
import { cupOfficialAttemptHandler } from '../../src/cups/cupOfficialAttemptRoutes.js'
import { VerifierUnavailable } from '../../src/verification/verifierFailure.js'

vi.mock('../../src/auth/guestLink.js', () => ({ admitGoogleCupParticipation: vi.fn() }))
vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ registeredGameUser: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ googleClientId: 'test' }) }))
vi.mock('../../src/moderation/publicContentSafety.js', () => ({ creatorSafetyKey: vi.fn(() => 'creator'), cosmosPublicContentSafety: vi.fn() }))
vi.mock('../../src/cups/weeklyCupManifestStore.js', () => ({ readCupManifest: vi.fn() }))
vi.mock('../../src/cups/cupEffectiveSchedule.js', () => ({ activeCupWeek: vi.fn(), withEffectiveCupWindow: vi.fn() }))
vi.mock('../../src/cups/cupOrderedAttemptService.js', () => ({ issueOfficialCupRound: vi.fn(), resumeOfficialCupRound: vi.fn(),
  restartOfficialCup: vi.fn(), submitOfficialCupRound: vi.fn() }))
vi.mock('../../src/cups/cupOrderedAttemptRetirement.js', () => ({ abandonOfficialCupAttempt: vi.fn() }))
vi.mock('../../src/cups/cupOfficialAttemptView.js', () => ({ publicProofStatus: vi.fn(), readOfficialAttemptView: vi.fn() }))

vi.mock('../../src/cups/cupPartitionAdmission.js', () => ({ issuePartitionedCupRound: vi.fn(), restartPartitionedCup: vi.fn() }))
vi.mock('../../src/cups/cupPartitionOutcome.js', () => ({ abandonPartitionedCup: vi.fn() }))
vi.mock('../../src/cups/cupPartitionAttemptService.js', () => ({ resumePartitionedCupRound: vi.fn(), submitPartitionedCupRound: vi.fn() }))

const context = { error: vi.fn() } as unknown as InvocationContext
const week = WEEKLY_CUP_START + 14
const snapshot = { ...weeklyCup(week), scoring: VERIFIED_CUP_SCORING }
const revision = cupSnapshotRevision(snapshot)
const sessionId = '11111111-1111-4111-8111-111111111111'
const base = { protocol: 1, week, revision }
const playerTuning = { revision: TUNED_CUP_TUNING_REVISION,
  allocation: { speed: 6, acceleration: 5, handling: 5, braking: 4, offroad: 5 } }
const suspended = vi.fn(async () => false)
function request(body: Record<string, unknown>, method = 'POST') {
  return { method, query: new URLSearchParams(), headers: new Headers(), text: async () => JSON.stringify(body) } as unknown as HttpRequest
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.mocked(registeredGameUser).mockResolvedValue('111')
  vi.mocked(readCupManifest).mockResolvedValue({ ...historicalCupManifest(week), snapshot, revision, _etag: '1', admission: 'locked' })
  vi.mocked(activeCupWeek).mockResolvedValue(week)
  vi.mocked(withEffectiveCupWindow).mockImplementation(async (_config, selection) => selection)
  vi.mocked(readOfficialAttemptView).mockResolvedValue(null)
  suspended.mockResolvedValue(false)
  vi.mocked(cosmosPublicContentSafety).mockReturnValue({ suspended } as unknown as ReturnType<typeof cosmosPublicContentSafety>)
})
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers() })

it('keeps installed clients readable and returns full counts to updated clients for the same run', async () => {
  const attempt = { status: 'ready' as const, week, revision, attemptId: sessionId, physicsVersion: 'b'.repeat(64),
    endsAt: snapshot.endsAt, roundCount: 3, roundTimesMs: [], remainingSessions: 48,
    remainingStarts: 9, remainingRestarts: 5, roundRestartRequired: false }
  vi.mocked(readOfficialAttemptView).mockResolvedValue(attempt)
  const read = request({ ...base, action: 'read' })
  const legacy = await cupOfficialAttemptHandler(read, context)
  expect(legacy.jsonBody).toEqual({ protocol: 1, attempt: { ...attempt, remainingStarts: 6, remainingRestarts: 3 } })
  read.query.set('contract', '2')
  expect((await cupOfficialAttemptHandler(read, context)).jsonBody).toEqual({ protocol: 1, attempt })
})

it('checks authentication and protocol before inspecting Cup storage', async () => {
  vi.mocked(registeredGameUser).mockRejectedValueOnce(new HttpError(401, 'Sign in'))
  expect((await cupOfficialAttemptHandler(request({ ...base, action: 'read' }), context)).status).toBe(401)
  expect((await cupOfficialAttemptHandler(request({ ...base, protocol: 0, action: 'issue' }), context)).status).toBe(426)
  expect(readCupManifest).not.toHaveBeenCalled()
  expect(context.error).not.toHaveBeenCalled()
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

it('rejects tuning for an active stock manifest before participation or issuance', async () => {
  const response = await cupOfficialAttemptHandler(request({ ...base, action: 'issue', playerTuning }), context)
  expect(response.status).toBe(400)
  expect(admitGoogleCupParticipation).not.toHaveBeenCalled()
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
  expect(readCupManifest).toHaveBeenCalledWith(expect.anything(), week, 'current')
})

it('binds a round restart to the exact previous session and checks suspension', async () => {
  const result = await cupOfficialAttemptHandler(request({ ...base, action: 'restart-round', sessionId }), context)
  expect(result.status).toBe(200)
  expect(issueOfficialCupRound).toHaveBeenCalledWith(expect.anything(), { userId: '111', week }, expect.any(Function), sessionId)
  suspended.mockResolvedValue(true)
  expect((await cupOfficialAttemptHandler(request({ ...base, action: 'restart-round', sessionId }), context)).status).toBe(403)
  expect(issueOfficialCupRound).toHaveBeenCalledOnce()
})

function partitionedCommand() {
  const next = FIRST_PARTITIONED_CUP_WEEK
  const snapshot = { ...weeklyCup(next), scoring: VERIFIED_CUP_SCORING }
  const revision = cupSnapshotRevision(snapshot)
  vi.mocked(readCupManifest).mockResolvedValue({ ...historicalCupManifest(next), snapshot, revision, _etag: 'new', admission: 'locked' })
  return { protocol: 1, week: next, revision }
}

it('passes an allocation to the new run only for a tuned verified manifest', async () => {
  const week = FIRST_PARTITIONED_CUP_WEEK
  const tuned = { ...weeklyCup(week), scoring: TUNED_CUP_SCORING }
  const revision = cupSnapshotRevision(tuned)
  vi.mocked(readCupManifest).mockResolvedValue({ ...historicalCupManifest(week), snapshot: tuned, revision, _etag: 'new', admission: 'locked' })
  const ref = { userId: '111', week }
  const base = { protocol: 1, week, revision }
  expect((await cupOfficialAttemptHandler(request({ ...base, action: 'issue', playerTuning }), context)).status).toBe(200)
  expect(issuePartitionedCupRound).toHaveBeenCalledWith(expect.anything(), ref, expect.any(Function), undefined, playerTuning)
  expect((await cupOfficialAttemptHandler(request({ ...base, action: 'restart', attemptId: sessionId, playerTuning }), context)).status).toBe(200)
  expect(restartPartitionedCup).toHaveBeenCalledWith(expect.anything(), ref, sessionId, expect.any(Function), playerTuning)
  expect((await cupOfficialAttemptHandler(request({ ...base, action: 'restart-round', sessionId, playerTuning }), context)).status).toBe(400)
  expect(issuePartitionedCupRound).toHaveBeenCalledOnce()
})

it.each(['legacy', 'partitioned'] as const)('logs a verifier outage safely for the %s Cup proof route', async storage => {
  const command = storage === 'partitioned' ? partitionedCommand() : base
  const submit = storage === 'partitioned' ? submitPartitionedCupRound : submitOfficialCupRound
  vi.mocked(submit).mockRejectedValueOnce(new VerifierUnavailable('worker'))

  expect(await cupOfficialAttemptHandler(request({ ...command, action: 'submit', sessionId, raw: '{}' }), context)).toMatchObject({
    status: 503, jsonBody: { error: 'Race verification temporarily unavailable.' },
  })
  expect(context.error).toHaveBeenCalledExactlyOnceWith('Verified Cup attempt unavailable',
    expect.stringContaining('"message":"Local replay worker failed."'))
  expect(JSON.stringify(vi.mocked(context.error).mock.calls)).not.toContain(sessionId)
})

it('dispatches every new-epoch command exclusively to the dedicated storage adapter', async () => {
  const command = partitionedCommand()
  const ref = { userId: '111', week: command.week }
  const cases = [
    { action: 'read' }, { action: 'issue' }, { action: 'resume' },
    { action: 'restart-round', sessionId }, { action: 'restart', attemptId: sessionId },
    { action: 'abandon', attemptId: sessionId }, { action: 'submit', sessionId, raw: '{}' },
  ]
  vi.mocked(publicProofStatus).mockReturnValue({ sessionId, status: 'pending' })
  for (const action of cases) {
    const result = await cupOfficialAttemptHandler(request({ ...command, ...action }), context)
    expect(result.status).toBe(action.action === 'submit' ? 202 : 200)
  }
  expect(issuePartitionedCupRound).toHaveBeenCalledWith(expect.anything(), ref)
  expect(issuePartitionedCupRound).toHaveBeenCalledWith(expect.anything(), ref, expect.any(Function), sessionId)
  expect(resumePartitionedCupRound).toHaveBeenCalledWith(expect.anything(), ref)
  expect(restartPartitionedCup).toHaveBeenCalledWith(expect.anything(), ref, sessionId)
  expect(abandonPartitionedCup).toHaveBeenCalledWith(expect.anything(), ref, sessionId)
  expect(submitPartitionedCupRound).toHaveBeenCalledWith(expect.anything(), { ...ref, sessionId, raw: '{}' })
  expect(readOfficialAttemptView).toHaveBeenCalledWith(expect.anything(), ref, expect.any(Number), expect.any(Number))
  expect(vi.mocked(readCupManifest).mock.calls.every(([, id, consistency]) => id === command.week && consistency === undefined)).toBe(true)
  expect(issueOfficialCupRound).not.toHaveBeenCalled()
  expect(resumeOfficialCupRound).not.toHaveBeenCalled()
  expect(submitOfficialCupRound).not.toHaveBeenCalled()
})

it('keeps unpublished new-epoch attempts unavailable and preserves suspended accepted recovery', async () => {
  const command = partitionedCommand()
  vi.mocked(readCupManifest).mockResolvedValueOnce(undefined)
  expect((await cupOfficialAttemptHandler(request({ ...command, action: 'issue' }), context)).status).toBe(409)
  suspended.mockResolvedValue(true)
  expect((await cupOfficialAttemptHandler(request({ ...command, action: 'issue' }), context)).status).toBe(403)
  expect(issuePartitionedCupRound).not.toHaveBeenCalled()
  expect((await cupOfficialAttemptHandler(request({ ...command, action: 'resume' }), context)).status).toBe(200)
  expect(resumePartitionedCupRound).toHaveBeenCalledWith(expect.anything(), { userId: '111', week: command.week })
})


it('rejects guest Cup actions before reading manifests or starting verification', async () => {
  vi.mocked(registeredGameUser).mockRejectedValue(new HttpError(403, 'Secure your account.'))
  for (const action of ['issue', 'resume', 'submit']) {
    expect((await cupOfficialAttemptHandler(request({ ...base, action }), context)).status).toBe(403)
  }
  expect(readCupManifest).not.toHaveBeenCalled()
  expect(submitOfficialCupRound).not.toHaveBeenCalled()
})

it('claims the current Cup before issue and checks existing ownership on later competition actions', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(snapshot.startsAt + 1000)
  vi.mocked(publicProofStatus).mockReturnValue({ sessionId, status: 'pending' })
  const actions = [
    { action: 'issue' }, { action: 'restart', attemptId: sessionId },
    { action: 'restart-round', sessionId }, { action: 'submit', sessionId, raw: '{}' },
  ]
  for (const action of actions) {
    const result = await cupOfficialAttemptHandler(request({ ...base, ...action }), context)
    expect([200, 202]).toContain(result.status)
  }
  expect(vi.mocked(admitGoogleCupParticipation).mock.calls.map(([, owner, selectedWeek, enter]) =>
    [owner, selectedWeek, enter])).toEqual([
    ['111', week, true], ['111', week, false], ['111', week, false], ['111', week, false],
  ])
  vi.mocked(admitGoogleCupParticipation).mockRejectedValueOnce(new HttpError(409, 'Previous profile entered.'))
  vi.mocked(issueOfficialCupRound).mockClear()
  expect((await cupOfficialAttemptHandler(request({ ...base, action: 'issue' }), context)).status).toBe(409)
  expect(issueOfficialCupRound).not.toHaveBeenCalled()
})

it('does not claim for inactive weeks or noncompetitive recovery', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(snapshot.endsAt)
  await cupOfficialAttemptHandler(request({ ...base, action: 'issue' }), context)
  vi.setSystemTime(snapshot.startsAt + 1000)
  for (const action of [{ action: 'read' }, { action: 'resume' }, { action: 'abandon', attemptId: sessionId }])
    await cupOfficialAttemptHandler(request({ ...base, ...action }), context)
  vi.mocked(activeCupWeek).mockResolvedValue(week + 7)
  await cupOfficialAttemptHandler(request({ ...base, action: 'issue' }), context)
  expect(admitGoogleCupParticipation).not.toHaveBeenCalled()
})
