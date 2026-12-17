import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { adminCupVerificationRecoveryHandler } from '../../src/admin/operations/cupVerificationRecoveryRoutes.js'
import { ADMIN_ORIGIN } from '../../src/admin/adminIdentity.js'
import { verifyGoogleUser } from '../../src/auth/auth.js'
import { getConfig } from '../../src/infrastructure/config.js'
import { cosmosPracticeProofStore, newPracticeProofJob } from '../../src/cups/cupPracticeProofStore.js'
import { createPracticeProofProcessor } from '../../src/cups/cupPracticeProof.js'
import type { RaceProofSession } from '../../src/verification/replayVerification.js'
import { VerifierUnavailable } from '../../src/verification/verifierFailure.js'
import { physicsVersion } from '../../src/verification/replayVerification.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ verifyGoogleUser: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('../../src/cups/cupPracticeProof.js', () => ({ createPracticeProofProcessor: vi.fn() }))
vi.mock('../../src/cups/cupPracticeProofStore.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/cups/cupPracticeProofStore.js')>(), cosmosPracticeProofStore: vi.fn(),
}))
vi.mock('../../src/verification/replayVerification.js', () => ({ physicsVersion: vi.fn() }))

const read = vi.fn().mockResolvedValue(null)
const context = { error: vi.fn(), log: vi.fn() } as unknown as InvocationContext
const request = (body: unknown, origin = ADMIN_ORIGIN) => ({
  method: 'POST', headers: new Headers({ origin, authorization: 'Bearer valid' }), text: async () => JSON.stringify(body),
}) as HttpRequest

beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_CLIENT_ID', 'admin-audience')
  vi.stubEnv('TRACKFORGE_ADMIN_GOOGLE_SUB', '123')
  vi.mocked(verifyGoogleUser).mockResolvedValue('123')
  vi.mocked(getConfig).mockReturnValue({} as ReturnType<typeof getConfig>)
  vi.mocked(cosmosPracticeProofStore).mockReturnValue({ read, write: vi.fn() })
  vi.mocked(physicsVersion).mockResolvedValue('a'.repeat(64))
})
afterEach(() => { vi.clearAllMocks(); vi.unstubAllEnvs() })

it('authenticates before reading and derives the account exclusively from the configured owner', async () => {
  expect(await adminCupVerificationRecoveryHandler(request({ action: 'read' }, 'https://other.example'), context)).toMatchObject({ status: 403 })
  vi.mocked(verifyGoogleUser).mockResolvedValueOnce('456')
  expect(await adminCupVerificationRecoveryHandler(request({ action: 'read' }), context)).toMatchObject({ status: 403 })
  expect(read).not.toHaveBeenCalled()
  expect(await adminCupVerificationRecoveryHandler(request({ action: 'read', userId: '456' }), context)).toMatchObject({ status: 400 })
  expect(read).not.toHaveBeenCalled()
  expect(await adminCupVerificationRecoveryHandler(request({ action: 'read' }), context)).toMatchObject({
    status: 200, jsonBody: { schemaVersion: 1, job: null, physicsVersion: 'a'.repeat(64) },
  })
  expect(read).toHaveBeenCalledExactlyOnceWith('123')
})

it('rejects arbitrary player selection and actions rather than exposing the proof store', async () => {
  expect(await adminCupVerificationRecoveryHandler(request({ action: 'retire', draftId: 'a'.repeat(64),
    sessionId: '11111111-1111-4111-8111-111111111111', userId: '456' }), context)).toMatchObject({ status: 400 })
  expect(await adminCupVerificationRecoveryHandler(request({ action: 'force-verify' }), context)).toMatchObject({ status: 400 })
  expect(read).not.toHaveBeenCalled()
})

it('retries only the exact accepted job through the shared processor and returns sanitized status', async () => {
  const now = Date.now()
  const draftId = 'b'.repeat(64)
  const session: RaceProofSession = {
    userId: '123', sessionId: '11111111-1111-4111-8111-111111111111',
    trackId: 'c'.repeat(64), revision: 'd'.repeat(64), physicsVersion: 'a'.repeat(64),
    issuedAt: now - 1000, expiresAt: now + 899_000,
    setup: { car: 'blue', laps: 1, seed: 1, cup: {
      attemptId: '22222222-2222-4222-8222-222222222222', revision: 'e'.repeat(64),
      roundIndex: 0, lighting: 'day', weather: 'clear',
    } },
  }
  const submission = { raw: 'private input tape', fingerprint: 'f'.repeat(64), receivedAt: now - 500 }
  const job = { ...newPracticeProofJob(draftId, session, 0, 1), submission }
  const process = vi.fn().mockResolvedValue(undefined)
  vi.mocked(createPracticeProofProcessor).mockReturnValue({ process } as ReturnType<typeof createPracticeProofProcessor>)
  read.mockResolvedValueOnce({ job, etag: '1' })
  expect(await adminCupVerificationRecoveryHandler(request({
    action: 'retry', draftId, sessionId: '33333333-3333-4333-8333-333333333333',
  }), context)).toMatchObject({ status: 409 })
  expect(process).not.toHaveBeenCalled()
  read.mockResolvedValueOnce({ job, etag: '1' }).mockResolvedValueOnce({
    job: { ...job, submission: { ...submission, receipt: {
      timeMicros: 120_000, proofHash: '0'.repeat(64), verificationMs: 12,
    } } }, etag: '2',
  })
  const result = await adminCupVerificationRecoveryHandler(request({
    action: 'retry', draftId, sessionId: session.sessionId,
  }), context)
  expect(process).toHaveBeenCalledExactlyOnceWith({ userId: '123', draftId, sessionId: session.sessionId })
  expect(result).toMatchObject({ status: 200, jsonBody: { job: { status: 'verified', timeMicros: 120_000, verificationMs: 12 } } })
  expect(JSON.stringify(result.jsonBody)).not.toContain(submission.raw)
  process.mockRejectedValueOnce(new VerifierUnavailable('upstream', 401))
  read.mockResolvedValueOnce({ job, etag: '1' })
  const failure = await adminCupVerificationRecoveryHandler(request({ action: 'retry', draftId, sessionId: session.sessionId }), context)
  expect(failure).toMatchObject({ status: 503, jsonBody: { error: 'Verifier upstream HTTP failure. (HTTP 401)' } })
  expect(context.error).toHaveBeenCalledWith('TF_OPERATION_FAILURE_V1 request service-error')
  expect(JSON.stringify(failure.jsonBody)).not.toContain(submission.raw)
})
