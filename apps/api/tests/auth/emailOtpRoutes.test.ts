import type { HttpRequest, InvocationContext } from '@azure/functions'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HttpError } from '../../src/http/http.js'
import { EmailOtpError } from '../../src/auth/emailOtp.js'

const mocks = vi.hoisted(() => ({ start: vi.fn(), verify: vi.fn(), resolve: vi.fn(), link: vi.fn(), issue: vi.fn(),
  principal: vi.fn(), revoke: vi.fn(), notDeleting: vi.fn(), admission: vi.fn(), requireClient: vi.fn() }))
vi.mock('../../src/infrastructure/monitoredFunctions.js', () => ({ registerHttp: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({ googleClientId: 'test' }) }))
vi.mock('../../src/auth/emailOtp.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/auth/emailOtp.js')>(),
  EmailOtpService: class { start = mocks.start; verify = mocks.verify },
}))
vi.mock('../../src/auth/emailOtpStore.js', () => ({ cosmosEmailOtpStore: () => ({}) }))
vi.mock('../../src/auth/accountCreationStore.js', () => ({ accountCreationRateStore: () => ({}) }))
vi.mock('../../src/auth/accountCreationPolicy.js', () => ({ accountCreationScope: () => ({ network: 'test' }),
  accountCreationAdmission: mocks.admission }))
vi.mock('../../src/auth/emailIdentity.js', () => ({ resolveEmailPlayerId: mocks.resolve, linkGuestEmailIdentity: mocks.link }))
vi.mock('../../src/auth/deviceSessions.js', () => ({ sessionStore: () => ({}), issueSession: mocks.issue,
  sessionPrincipal: mocks.principal, revokeSession: mocks.revoke }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: mocks.notDeleting }))
vi.mock('../../src/auth/clientVersion.js', () => ({ requireCurrentClient: mocks.requireClient }))
import { emailOtpHandler } from '../../src/auth/emailOtpRoutes.js'

const context = { error: vi.fn() } as unknown as InvocationContext
const player = `guest_${'b'.repeat(32)}`
const other = `guest_${'c'.repeat(32)}`
const subject = `email_${'a'.repeat(64)}`
const body = { challengeId: 'challenge', code: '123456' }
const request = (value: unknown, headers: Record<string, string> = {}, method = 'POST') =>
  ({ method, headers: new Headers(headers), text: async () => JSON.stringify(value) }) as HttpRequest
const start = emailOtpHandler('start')
const verify = emailOtpHandler('verify')

beforeEach(() => {
  vi.stubEnv('TRACKFORGE_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_SESSIONS_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ACCOUNT_DELETION_ENABLED', 'true')
  vi.stubEnv('TRACKFORGE_ACCOUNT_DELETION_WEB_ORIGIN', 'https://delete.example.test')
  mocks.start.mockResolvedValue({ challengeId: 'challenge' })
  mocks.verify.mockResolvedValue({ subject })
  mocks.resolve.mockResolvedValue(player)
  mocks.link.mockResolvedValue({ userId: player, kind: 'registered' })
  mocks.principal.mockResolvedValue({ userId: player, kind: 'guest' })
  mocks.issue.mockResolvedValue({ userId: player, accessToken: 'access', refreshToken: 'refresh', accessExpiresAt: 1, expiresAt: 2 })
  mocks.admission.mockReturnValue(async () => {})
})
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs() })

it('admits browser email requests only from the dedicated game origin', async () => {
  const gameOrigin = 'https://wheeligans.whatfees.ca'
  vi.stubEnv('TRACKFORGE_ALLOWED_ORIGINS', `https://trackforge.local,${gameOrigin}`)
  const preflight = { origin: gameOrigin, 'access-control-request-method': 'POST',
    'access-control-request-headers': 'content-type,x-trackforge-client,x-trackforge-installation' }
  for (const action of [start, verify]) {
    const result = await action(request(undefined, preflight, 'OPTIONS'), context)
    expect(result).toMatchObject({ status: 204, headers: { 'Access-Control-Allow-Origin': gameOrigin,
      'Access-Control-Allow-Headers': 'Authorization, Content-Type, X-TrackForge-Client, X-TrackForge-Installation, X-TrackForge-Shop' } })
    const forbidden = await action(request(undefined, { ...preflight, origin: 'https://html-classic.itch.zone' }, 'OPTIONS'), context)
    expect(forbidden.status).toBe(403)
    expect(forbidden.headers).not.toHaveProperty('Access-Control-Allow-Origin')
  }
  expect(mocks.start).not.toHaveBeenCalled()
  expect(mocks.verify).not.toHaveBeenCalled()
  expect(mocks.issue).not.toHaveBeenCalled()
})

it('starts a challenge without resolving an identity or disclosing existence', async () => {
  const result = await start(request({ email: 'player@example.test' }), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toEqual({ challengeId: 'challenge' })
  expect(mocks.start).toHaveBeenCalledWith('player@example.test', 'test')
  expect(mocks.resolve).not.toHaveBeenCalled()
})
it('does not issue sessions for an invalid or replayed code', async () => {
  mocks.verify.mockResolvedValue(null)
  expect((await verify(request(body), context)).status).toBe(401)
  expect(mocks.resolve).not.toHaveBeenCalled()
  expect(mocks.issue).not.toHaveBeenCalled()
})
it('resolves a verified subject through shared account admission and issues a normal device session', async () => {
  const result = await verify(request(body), context)
  expect(result.status).toBe(200)
  expect(result.jsonBody).toMatchObject({ userId: player, accountKind: 'registered', refreshToken: 'refresh' })
  expect(mocks.admission).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'email')
  expect(mocks.resolve).toHaveBeenCalledWith(expect.anything(), subject, expect.any(Function))
  expect(mocks.notDeleting).toHaveBeenCalledWith(expect.anything(), player)
})
it('does not issue a session when a remembered account differs', async () => {
  const result = await verify(request({ ...body, expectedUserId: other }), context)
  expect(result.status).toBe(403)
  expect(mocks.issue).not.toHaveBeenCalled()
  expect(mocks.admission).not.toHaveBeenCalled()
})
it('requires the existing guest bearer for explicit secure-account linking', async () => {
  const result = await verify(request(body, { authorization: 'Bearer test' }), context)
  expect(result.status).toBe(200)
  expect(mocks.link).toHaveBeenCalledWith(expect.anything(), player, subject)
  expect(mocks.resolve).not.toHaveBeenCalled()
  expect(mocks.principal).toHaveBeenCalledTimes(3)
})
it('does not link a guest whose proof was revoked before the identity write', async () => {
  mocks.principal.mockResolvedValueOnce({ userId: player, kind: 'guest' }).mockRejectedValueOnce(new HttpError(401, 'Revoked.'))
  expect((await verify(request(body, { authorization: 'Bearer test' }), context)).status).toBe(401)
  expect(mocks.link).not.toHaveBeenCalled()
  expect(mocks.issue).not.toHaveBeenCalled()
})
it('revokes the newly issued session if guest proof is revoked during linking', async () => {
  mocks.principal.mockResolvedValueOnce({ userId: player, kind: 'guest' }).mockResolvedValueOnce({ userId: player, kind: 'guest' })
    .mockRejectedValueOnce(new HttpError(401, 'Revoked.'))
  expect((await verify(request(body, { authorization: 'Bearer test' }), context)).status).toBe(401)
  expect(mocks.revoke).toHaveBeenCalledWith(expect.anything(), 'refresh')
})
it('prevents public deletion page verification from creating a new owner or requiring game headers', async () => {
  mocks.resolve.mockImplementation(async (_config, value, beforeCreate) => { await beforeCreate(value); return player })
  const result = await verify(request({ ...body, existingOnly: true }, { origin: 'https://delete.example.test' }), context)
  expect(result.status).toBe(401)
  expect(mocks.admission).not.toHaveBeenCalled()
  expect(mocks.requireClient).not.toHaveBeenCalled()
  expect(mocks.issue).not.toHaveBeenCalled()
})
it('maps rate limits and invalid addresses to bounded errors', async () => {
  mocks.start.mockRejectedValueOnce(new EmailOtpError('throttled')).mockRejectedValueOnce(new EmailOtpError('invalid-email'))
  expect((await start(request({ email: 'player@example.test' }), context)).status).toBe(429)
  expect((await start(request({ email: 'bad' }), context)).status).toBe(400)
})
it('does not disclose provider error or credentials', async () => {
  mocks.start.mockRejectedValue(new Error('provider secret test'))
  const result = await start(request({ email: 'player@example.test' }), context)
  expect(result.status).toBe(503)
  expect(JSON.stringify(result.jsonBody)).not.toContain('provider secret')
  expect(JSON.stringify(vi.mocked(context.error).mock.calls)).not.toContain('provider secret')
})
it('rejects malformed fields before checking or sending codes', async () => {
  expect((await start(request({ email: 'player@example.test', extra: true }), context)).status).toBe(400)
  expect((await verify(request({ ...body, expectedUserId: 'invalid' }), context)).status).toBe(400)
  expect(mocks.start).not.toHaveBeenCalled()
  expect(mocks.verify).not.toHaveBeenCalled()
})
