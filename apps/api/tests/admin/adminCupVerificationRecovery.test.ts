import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { HttpRequest, InvocationContext } from '@azure/functions'
import { adminCupVerificationRecoveryHandler } from '../../src/admin/operations/cupVerificationRecoveryRoutes.js'
import { ADMIN_ORIGIN } from '../../src/admin/adminIdentity.js'
import { verifyGoogleUser } from '../../src/auth/auth.js'
import { getConfig } from '../../src/infrastructure/config.js'
import { cosmosPracticeProofStore } from '../../src/cups/cupPracticeProofStore.js'
import { physicsVersion } from '../../src/verification/replayVerification.js'

vi.mock('@azure/functions', () => ({ app: { http: vi.fn() } }))
vi.mock('../../src/auth/auth.js', () => ({ verifyGoogleUser: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: vi.fn() }))
vi.mock('../../src/cups/cupPracticeProof.js', () => ({ createPracticeProofProcessor: vi.fn() }))
vi.mock('../../src/cups/cupPracticeProofStore.js', () => ({ cosmosPracticeProofStore: vi.fn() }))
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
