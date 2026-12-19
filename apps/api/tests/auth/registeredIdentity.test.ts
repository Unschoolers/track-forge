import { expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { linkRegisteredIdentity, resolveRegisteredIdentity, type VerifiedProviderIdentity } from '../../src/auth/registeredIdentity.js'

const storage = vi.hoisted(() => ({ reserve: vi.fn(), link: vi.fn() }))
vi.mock('../../src/auth/guestLink.js', () => ({ reserveLegacyGoogleOwner: storage.reserve, linkGuestGoogleIdentity: storage.link }))
const config = {} as ApiConfig
const admit = vi.fn(async () => {})

it('uses Google namespace and preserves the legacy owner mapping', async () => {
  storage.reserve.mockResolvedValueOnce('guest_owner')
  await expect(resolveRegisteredIdentity(config, { provider: 'google', subject: '123' }, admit)).resolves.toBe('guest_owner')
  expect(storage.reserve).toHaveBeenCalledWith(config, '123', admit)
})

it('rejects unsupported providers and malformed Google subjects before storage', () => {
  storage.reserve.mockClear(); storage.link.mockClear()
  const unsupported = { provider: 'email', subject: '123' } as unknown as VerifiedProviderIdentity
  expect(() => resolveRegisteredIdentity(config, unsupported, admit)).toThrow()
  expect(() => linkRegisteredIdentity(config, 'guest_owner', unsupported, async () => {})).toThrow()
  expect(() => resolveRegisteredIdentity(config, { provider: 'google', subject: 'guest_123' }, admit)).toThrow()
  expect(storage.reserve).not.toHaveBeenCalled()
  expect(storage.link).not.toHaveBeenCalled()
})
