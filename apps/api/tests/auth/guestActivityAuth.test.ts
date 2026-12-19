import type { HttpRequest } from '@azure/functions'
import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  sessionUser: vi.fn(),
  authenticate: vi.fn(),
  deletion: vi.fn(),
}))
vi.mock('../../src/auth/deviceSessions.js', () => ({ sessionStore: () => ({}), sessionUser: mocks.sessionUser }))
vi.mock('../../src/auth/identityStore.js', () => ({ authenticateGuestIdentity: mocks.authenticate }))
vi.mock('../../src/infrastructure/config.js', () => ({ getConfig: () => ({}) }))
vi.mock('../../src/auth/clientVersion.js', () => ({ requireCurrentClient: () => {} }))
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
  mocks.sessionUser.mockResolvedValue(guest)
  mocks.authenticate.mockResolvedValue('guest')
  await expect(gamePrincipal(request, 'audience')).resolves.toEqual({ userId: guest, kind: 'guest' })
  expect(mocks.authenticate).toHaveBeenCalledTimes(1)
  await expect(gameUser(request, 'audience')).resolves.toBe(guest)
  expect(mocks.authenticate).toHaveBeenCalledTimes(2)
})

it('denies a guest request before deletion admission when activity fencing fails', async () => {
  mocks.sessionUser.mockResolvedValue(guest)
  mocks.authenticate.mockRejectedValue(new Error('purging'))
  await expect(gameUser(request, 'audience')).rejects.toThrow('purging')
  expect(mocks.deletion).not.toHaveBeenCalled()
})

it('preserves the numeric session path without guest identity storage', async () => {
  mocks.sessionUser.mockResolvedValue('123')
  await expect(gamePrincipal(request, 'audience')).resolves.toEqual({ userId: '123', kind: 'registered' })
  expect(mocks.authenticate).not.toHaveBeenCalled()
})
