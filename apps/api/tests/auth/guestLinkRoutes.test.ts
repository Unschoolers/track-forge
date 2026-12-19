import type { HttpRequest, InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HttpError } from '../../src/http/http.js'

const mocks = vi.hoisted(() => ({ principal: vi.fn(), issue: vi.fn(), revoke: vi.fn(), proof: vi.fn(), link: vi.fn(), existing: vi.fn(), replace: vi.fn(), resolve: vi.fn(), compare: vi.fn(), readGuest: vi.fn() }))
vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ googleClientId: 'web-client' }) }))
vi.mock('../../src/auth/clientVersion.js', () => ({ requireCurrentClient: vi.fn() }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/auth/deviceSessions.js', () => ({ sessionStore: () => ({}), sessionPrincipal: mocks.principal, issueSession: mocks.issue, revokeSession: mocks.revoke }))
vi.mock('../../src/auth/googleIdentity.js', () => ({ verifyGoogleIdentity: mocks.proof }))
vi.mock('../../src/auth/registeredIdentity.js', () => ({ linkRegisteredIdentity: mocks.link, existingRegisteredOwner: mocks.existing, replaceRegisteredOwner: mocks.replace, resolveRegisteredIdentity: mocks.resolve }))
vi.mock('../../src/auth/accountChoice.js', () => ({ compareAccountOwners: mocks.compare, sameComparison: (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b) }))
vi.mock('../../src/auth/identityStore.js', () => ({ readGuestIdentity: mocks.readGuest }))
vi.mock('../../src/auth/legacyFootprintAudit.js', () => ({ auditLegacyFootprint: vi.fn(async () => 'noEvidence') }))
import { guestLinkHandler } from '../../src/auth/guestLinkRoutes.js'
const owner = `guest_${'a'.repeat(32)}`
const other = '123'
const comparison = { guest: { userId: owner, xp: 120, cans: 4, legendary: 0, revision: 1 }, existing: { userId: other, xp: 400, cans: 6, legendary: 2, revision: 3 } }
const context = { error: vi.fn() } as unknown as InvocationContext
const request = (body: unknown) => ({ method: 'POST', url: 'https://example.test/session/guest/link',
  headers: new Headers({ authorization: 'Bearer tf1a.test' }), text: async () => JSON.stringify(body) }) as HttpRequest
beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_SESSIONS_ENABLED', 'true')
  mocks.principal.mockResolvedValue({ userId: owner, kind: 'guest' })
  mocks.proof.mockResolvedValue({ provider: 'google', subject: '123' })
  mocks.link.mockResolvedValue({ userId: owner, kind: 'registered' })
  mocks.readGuest.mockResolvedValue({ userId: owner, kind: 'guest', state: 'active' })
  mocks.existing.mockResolvedValue(undefined)
  mocks.compare.mockResolvedValue(comparison)
  mocks.resolve.mockResolvedValue(other)
  mocks.replace.mockResolvedValue(owner)
  mocks.issue.mockResolvedValue({ userId: owner, accessToken: 'access', refreshToken: 'refresh', accessExpiresAt: 1, expiresAt: 2 })
})
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs() })
it('requires independent proof and returns a new registered session for the same owner', async () => {
  const result = await guestLinkHandler(request({ idToken: 'abc.def.ghi' }), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ userId: owner, accountKind: 'registered', refreshToken: 'refresh' })
  expect(mocks.link).toHaveBeenCalledWith(expect.anything(), owner, { provider: 'google', subject: '123' }, expect.any(Function))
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

it('returns both summaries without changing either account or issuing a session', async () => {
  mocks.existing.mockResolvedValue(other)
  const result = await guestLinkHandler(request({ idToken: 'abc.def.ghi' }), context)
  expect(result.status).toBe(409)
  expect(result.jsonBody).toMatchObject({ code: 'account_choice', comparison })
  expect(mocks.replace).not.toHaveBeenCalled()
  expect(mocks.link).not.toHaveBeenCalled()
  expect(mocks.issue).not.toHaveBeenCalled()
})
it.each(['guest', 'existing'] as const)('requires exact comparison and keeps only the selected %s owner', async choice => {
  mocks.existing.mockResolvedValue(other)
  const selected = comparison[choice].userId
  mocks.issue.mockResolvedValue({ userId: selected, accessToken: 'access', refreshToken: 'refresh', accessExpiresAt: 1, expiresAt: 2 })
  const result = await guestLinkHandler(request({ idToken: 'abc.def.ghi', choice, comparison }), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ userId: selected, accountKind: 'registered' })
  expect(mocks.issue).toHaveBeenCalledWith(expect.anything(), selected, expect.any(Number), 'registered')
  if (choice === 'guest') expect(mocks.replace).toHaveBeenCalledWith(expect.anything(), { provider: 'google', subject: '123' }, owner, other)
  else expect(mocks.replace).not.toHaveBeenCalled()
})
it('refreshes a stale comparison instead of replacing or switching accounts', async () => {
  mocks.existing.mockResolvedValue(other)
  const stale = { ...comparison, existing: { ...comparison.existing, xp: 399 } }
  const result = await guestLinkHandler(request({ idToken: 'abc.def.ghi', choice: 'guest', comparison: stale }), context)
  expect(result.status).toBe(409)
  expect(result.jsonBody).toMatchObject({ code: 'account_choice', comparison })
  expect(mocks.replace).not.toHaveBeenCalled()
  expect(mocks.issue).not.toHaveBeenCalled()
})
it('refuses a choice once no conflicting owner exists', async () => {
  expect((await guestLinkHandler(request({ idToken: 'abc.def.ghi', choice: 'guest', comparison }), context)).status).toBe(409)
  expect(mocks.link).not.toHaveBeenCalled()
  expect(mocks.replace).not.toHaveBeenCalled()
})
it('never changes a previously started replacement to another owner', async () => {
  mocks.existing.mockResolvedValue(other)
  mocks.readGuest.mockResolvedValue({ userId: owner, kind: 'guest', state: 'linking', linkSubject: '123' })
  expect((await guestLinkHandler(request({ idToken: 'abc.def.ghi', choice: 'existing', comparison }), context)).status).toBe(409)
  expect(mocks.issue).not.toHaveBeenCalled()
})
