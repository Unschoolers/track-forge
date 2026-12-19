import type { HttpRequest } from '@azure/functions'
import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  sessionPrincipal: vi.fn(),
  authenticate: vi.fn(),
  deletion: vi.fn(),
  admitLegacy: vi.fn(),
  version: vi.fn(),
}))
vi.mock('../../src/auth/deviceSessions.js', () => ({ sessionStore: () => ({}), sessionPrincipal: mocks.sessionPrincipal }))
vi.mock('../../src/auth/guestLink.js', () => ({ admitLegacyGoogleSession: mocks.admitLegacy, reserveLegacyGoogleOwner: vi.fn() }))
vi.mock('../../src/auth/identityStore.js', () => ({ authenticateGuestIdentity: mocks.authenticate }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/auth/clientVersion.js', () => ({ requireCurrentClient: mocks.version }))
vi.mock('../../src/account/accountDeletionStore.js', () => ({
  accountDeletionEnabled: () => true, requireAccountNotDeleting: mocks.deletion,
}))
import { gamePrincipal, gameUser } from '../../src/auth/auth.js'

const request = { headers: new Headers({ authorization: 'Bearer tf1a.test' }) } as HttpRequest
const guest = `guest_${'a'.repeat(32)}`

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('TRACKFORGE_SESSIONS_ENABLED', 'true')
})

it('admits guest session activity once per request before returning its principal', async () => {
  mocks.sessionPrincipal.mockResolvedValue({ userId: guest, kind: 'guest' })
  mocks.authenticate.mockResolvedValue('guest')
  await expect(gamePrincipal(request, 'audience')).resolves.toEqual({ userId: guest, kind: 'guest' })
  expect(mocks.authenticate).toHaveBeenCalledTimes(1)
  await expect(gameUser(request, 'audience')).resolves.toBe(guest)
  expect(mocks.authenticate).toHaveBeenCalledTimes(2)
})

it('denies a guest request before deletion admission when activity fencing fails', async () => {
  mocks.sessionPrincipal.mockResolvedValue({ userId: guest, kind: 'guest' })
  mocks.authenticate.mockRejectedValue(new Error('purging'))
  await expect(gameUser(request, 'audience')).rejects.toThrow('purging')
  expect(mocks.deletion).not.toHaveBeenCalled()
})

it('preserves the numeric session path without guest identity storage', async () => {
  mocks.sessionPrincipal.mockResolvedValue({ userId: '123', kind: 'registered' })
  await expect(gamePrincipal(request, 'audience')).resolves.toEqual({ userId: '123', kind: 'registered' })
  expect(mocks.authenticate).not.toHaveBeenCalled()
  expect(mocks.admitLegacy).toHaveBeenCalledWith({}, '123')
})


it('rejects a guest credential after the identity becomes registered', async () => {
  mocks.sessionPrincipal.mockResolvedValue({ userId: guest, kind: 'guest' })
  mocks.authenticate.mockResolvedValue('registered')
  await expect(gamePrincipal(request, 'audience')).rejects.toMatchObject({ status: 401 })
  expect(mocks.deletion).not.toHaveBeenCalled()
})

it('rejects an outdated client before reading or reserving a numeric session', async () => {
  mocks.version.mockImplementationOnce(() => { throw new Error('update required') })
  await expect(gamePrincipal(request, 'audience')).rejects.toThrow('update required')
  expect(mocks.sessionPrincipal).not.toHaveBeenCalled()
  expect(mocks.admitLegacy).not.toHaveBeenCalled()
})
