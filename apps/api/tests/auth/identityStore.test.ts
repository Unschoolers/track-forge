import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'

const storage = vi.hoisted(() => ({ read: vi.fn(), replace: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: () => ({ item: () => ({ read: storage.read, replace: storage.replace }) }),
}))
import { guestIdentityId, readGuestIdentity, replaceGuestIdentity, resolveAccountKind } from '../../src/auth/identityStore.js'

const config: ApiConfig = { cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'test' }
const userId = 'guest_' + 'a'.repeat(32)
const row = { id: guestIdentityId, userId, kind: 'guest' as const, state: 'active' as const, lastActiveAt: 123 }

beforeEach(() => { vi.resetAllMocks() })

describe('player identity', () => {
  it('accepts only numeric legacy and lowercase 128-bit guest IDs', () => {
    for (const value of ['1', '0'.repeat(128), userId]) expect(isPlayerId(value)).toBe(true)
    for (const value of ['', '1'.repeat(129), 'guest_' + 'A'.repeat(32), 'guest_' + 'a'.repeat(31), null, 1]) {
      expect(isPlayerId(value)).toBe(false)
    }
  })
  it('preserves legacy kind without reading guest storage', async () => {
    await expect(resolveAccountKind(config, '123')).resolves.toBe('registered')
    expect(storage.read).not.toHaveBeenCalled()
  })
  it('derives kind from durable state and rejects missing, malformed and non-active rows', async () => {
    storage.read.mockResolvedValueOnce({ resource: { ...row, _etag: 'e1' } })
      .mockResolvedValueOnce({ resource: { ...row, kind: 'registered', _etag: 'e2' } })
      .mockResolvedValueOnce({ resource: undefined })
      .mockResolvedValueOnce({ resource: { ...row, state: 'purging', _etag: 'e3' } })
      .mockResolvedValueOnce({ resource: { ...row, _etag: '' } })
    await expect(resolveAccountKind(config, userId)).resolves.toBe('guest')
    await expect(resolveAccountKind(config, userId)).resolves.toBe('registered')
    await expect(resolveAccountKind(config, userId)).rejects.toMatchObject({ status: 401 })
    await expect(resolveAccountKind(config, userId)).rejects.toMatchObject({ status: 401 })
    await expect(readGuestIdentity(config, userId)).rejects.toThrow('Invalid guest identity record.')
  })
  it('reports stale conditional writes and propagates storage failures', async () => {
    storage.replace.mockRejectedValueOnce({ code: 412 }).mockRejectedValueOnce(new Error('offline'))
    await expect(replaceGuestIdentity(config, row, 'old')).resolves.toBe(false)
    await expect(replaceGuestIdentity(config, row, 'old')).rejects.toThrow('offline')
    expect(storage.replace).toHaveBeenCalledWith(row, { accessCondition: { type: 'IfMatch', condition: 'old' } })
  })
})
