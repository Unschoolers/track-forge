import { generateKeyPairSync, sign } from 'node:crypto'
import type { HttpRequest } from '@azure/functions'
import { OAuth2Client } from 'google-auth-library'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { gameUser, verifyGoogleUser } from '../../src/auth/auth.js'

vi.mock('../../src/auth/guestLink.js', () => ({ admitLegacyGoogleSession: vi.fn(), reserveLegacyGoogleOwner: vi.fn(async (_config, subject) => subject) }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({ requireAccountNotDeleting: vi.fn() }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
import { reserveLegacyGoogleOwner } from '../../src/auth/guestLink.js'

const audience = 'trackforge.apps.googleusercontent.com'
const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const other = generateKeyPairSync('rsa', { modulusLength: 2048 })
const cert = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString()
function jwt(overrides: Record<string, unknown> = {}, key = keys.privateKey) {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const data = `${encode({ alg: 'RS256', kid: 'test' })}.${encode({
    aud: audience, iss: 'https://accounts.google.com', sub: '1234567', iat: now, exp: now + 3600, ...overrides,
  })}`
  return `${data}.${sign('RSA-SHA256', Buffer.from(data), key).toString('base64url')}`
}
function request(token: string) {
  return { headers: new Headers({ Authorization: `Bearer ${token}` }) } as HttpRequest
}
beforeEach(() => {
  vi.mocked(reserveLegacyGoogleOwner).mockClear()
  vi.spyOn(OAuth2Client.prototype, 'getFederatedSignonCertsAsync').mockResolvedValue({ certs: { test: cert }, format: 'PEM' } as Awaited<ReturnType<OAuth2Client['getFederatedSignonCertsAsync']>>)
})
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

describe('Google ID token validation (real RSA signature checks)', () => {
  it('accepts the exact Track Forge audience and stable Google subject', async () => {
    await expect(gameUser(request(jwt()), audience)).resolves.toBe('1234567')
  })
  it('accepts only the explicitly configured desktop audience during device exchange', async () => {
    const desktop = 'desktop.apps.googleusercontent.com'
    await expect(verifyGoogleUser(request(jwt({ aud: desktop })), [audience, desktop])).resolves.toBe('1234567')
    await expect(verifyGoogleUser(request(jwt()), [audience, desktop])).resolves.toBe('1234567')
    await expect(verifyGoogleUser(request(jwt({ aud: 'unrelated-client' })), [audience, desktop])).rejects.toMatchObject({ status: 401 })
    await expect(gameUser(request(jwt({ aud: desktop })), audience)).rejects.toMatchObject({ status: 401 })
  })
  it.each([{ aud: 'other-client' }, { iss: 'https://evil.example' }, { exp: 1 }, { sub: '' }, { sub: 'not-a-google-id' }])('rejects invalid claims %j', async claims => {
    await expect(gameUser(request(jwt(claims)), audience)).rejects.toMatchObject({ status: 401 })
  })
  it('rejects a forged signature', async () => {
    await expect(gameUser(request(jwt({}, other.privateKey)), audience)).rejects.toMatchObject({ status: 401 })
  })
  it('rejects malformed credentials without fetching certificates', async () => {
    await expect(gameUser(request('bad-token'), audience)).rejects.toMatchObject({ status: 401 })
    expect(OAuth2Client.prototype.getFederatedSignonCertsAsync).not.toHaveBeenCalled()
  })
  it('distinguishes unavailable Google certificates from invalid credentials', async () => {
    vi.mocked(OAuth2Client.prototype.getFederatedSignonCertsAsync).mockRejectedValueOnce(new Error('offline'))
    await expect(gameUser(request(jwt()), audience)).rejects.toMatchObject({ status: 503 })
  })
})

it('enforces the published minimum on valid credentials, without blocking account deletion', async () => {
  vi.stubEnv('TRACKFORGE_MIN_GITHUB_BUILD', '3648.2')
  const old = request(jwt())
  await expect(gameUser(old, audience)).rejects.toMatchObject({ status: 426 })
  expect(reserveLegacyGoogleOwner).not.toHaveBeenCalled()
  await expect(gameUser(old, audience, { allowDeletionPending: true })).resolves.toBe('1234567')
  old.headers.set('X-TrackForge-Client', 'github/3648.2')
  await expect(gameUser(old, audience)).resolves.toBe('1234567')
})
