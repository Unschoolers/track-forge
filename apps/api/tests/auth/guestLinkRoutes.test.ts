import type { HttpRequest, InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HttpError } from '../../src/http/http.js'

const mocks = vi.hoisted(() => ({ principal: vi.fn(), issue: vi.fn(), revoke: vi.fn(), proof: vi.fn(), link: vi.fn() }))
vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ googleClientId: 'web-client' }) }))
vi.mock('../../src/auth/clientVersion.js', () => ({ requireCurrentClient: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/auth/deviceSessions.js', () => ({ sessionStore: () => ({}), sessionPrincipal: mocks.principal, issueSession: mocks.issue, revokeSession: mocks.revoke }))
vi.mock('../../src/auth/googleIdentity.js', () => ({ verifyGoogleIdentity: mocks.proof }))
vi.mock('../../src/auth/guestLink.js', () => ({ linkGuestGoogleIdentity: mocks.link }))
vi.mock('../../src/auth/legacyFootprintAudit.js', () => ({ auditLegacyFootprint: vi.fn(async () => 'noEvidence') }))
import { guestLinkHandler } from '../../src/auth/guestLinkRoutes.js'
const owner = `guest_${'a'.repeat(32)}`
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (body: unknown) => ({ method: 'POST', url: 'https://example.test/session/guest/link',
  headers: new Headers({ authorization: 'Bearer tf1a.test' }), text: async () => JSON.stringify(body) }) as HttpRequest
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_SESSIONS_ENABLED', 'true')
  mocks.principal.mockResolvedValue({ userId: owner, kind: 'guest' })
  mocks.proof.mockResolvedValue({ provider: 'google', subject: '123' })
  mocks.link.mockResolvedValue({ userId: owner, kind: 'registered' })
  mocks.issue.mockResolvedValue({ userId: owner, accessToken: 'access', refreshToken: 'refresh', accessExpiresAt: 1, expiresAt: 2 })
})
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs() })
it('requires independent proof and returns a new registered session for the same owner', async () => {
  const result = await guestLinkHandler(request({ idToken: 'abc.def.ghi' }), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ userId: owner, accountKind: 'registered', refreshToken: 'refresh' })
  expect(mocks.link).toHaveBeenCalledWith(expect.anything(), owner, '123', expect.any(Function))
  expect(mocks.issue).toHaveBeenCalledWith(expect.anything(), owner, expect.any(Number), 'registered')
})
it('preserves a guest and does not issue a session on a subject conflict', async () => {
  mocks.link.mockRejectedValue(new HttpError(409, 'Already in use.'))
  expect((await guestLinkHandler(request({ idToken: 'abc.def.ghi' }), context)).status).toBe(409)
  expect(mocks.issue).not.toHaveBeenCalled()
})
it('revokes a new session if the guest credential is revoked during issuance', async () => {
  mocks.principal.mockResolvedValueOnce({ userId: owner, kind: 'guest' }).mockResolvedValueOnce({ userId: owner, kind: 'guest' }).mockRejectedValueOnce(new HttpError(401, 'Revoked.'))
  expect((await guestLinkHandler(request({ idToken: 'abc.def.ghi' }), context)).status).toBe(401)
  expect(mocks.revoke).toHaveBeenCalledWith(expect.anything(), 'refresh')
})

it('does not bind or issue a session when credential verification fails', async () => {
  mocks.proof.mockRejectedValue(new HttpError(401, 'Invalid credential.'))
  expect((await guestLinkHandler(request({ idToken: 'abc.def.ghi' }), context)).status).toBe(401)
  expect(mocks.link).not.toHaveBeenCalled()
  expect(mocks.issue).not.toHaveBeenCalled()
})
