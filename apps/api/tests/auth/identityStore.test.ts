import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'

vi.mock('../../src/infrastructure/partitionSessionFence.js', () => ({
  readCurrentPartitionItem: (container: { item: (id: string, partition: string) => { read: () => Promise<unknown> } }, _field: string, partition: string, id: string) => container.item(id, partition).read(),
}))
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'

const storage = vi.hoisted(() => ({ read: vi.fn(), replace: vi.fn(), containerRead: vi.fn() }))
vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({
  cosmosContainer: () => ({ item: () => ({ read: storage.read, replace: storage.replace }), read: storage.containerRead }),
}))
import { authenticateGuestIdentity, guestIdentityId, readGuestIdentity, replaceGuestIdentity, resolveAccountKind, resolveGooglePlayerId } from '../../src/auth/identityStore.js'

const config: ApiConfig = { cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'test' }
const userId = `guest_${'a'.repeat(32)}`
const row = { id: guestIdentityId, userId, kind: 'guest' as const, state: 'active' as const, lastActiveAt: 123 }

beforeEach(() => { vi.resetAllMocks() })

describe('player identity', () => {
  it('accepts only numeric legacy and lowercase 128-bit guest IDs', () => {
    for (const value of ['1', '0'.repeat(128), userId]) expect(isPlayerId(value)).toBe(true)
    for (const value of ['', '1'.repeat(129), `guest_${'A'.repeat(32)}`, `guest_${'a'.repeat(31)}`, null, 1]) {
      expect(isPlayerId(value)).toBe(false)
    }
  })
  it('preserves legacy kind without reading guest storage', async () => {
    await expect(resolveAccountKind(config, '123')).resolves.toBe('registered')
    expect(storage.read).not.toHaveBeenCalled()
  })
  it('derives kind from durable state and rejects missing, malformed and non-active rows', async () => {
    storage.read.mockResolvedValueOnce({ resource: { ...row, _etag: 'e1' } })
      .mockResolvedValueOnce({ resource: { ...row, kind: 'registered', linkSubject: '123', _etag: 'e2' } })
      .mockResolvedValueOnce({ resource: { id: 'google-identity', userId: '123', playerId: userId, state: 'bound' } })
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
    storage.read.mockResolvedValue({ resource: { ...row, _etag: 'old' } })
    storage.replace.mockRejectedValueOnce({ code: 412 }).mockRejectedValueOnce(new Error('offline'))
    await expect(replaceGuestIdentity(config, row, 'old')).resolves.toBe(false)
    await expect(replaceGuestIdentity(config, row, 'old')).rejects.toThrow('offline')
    expect(storage.replace).toHaveBeenCalledWith(row, { accessCondition: { type: 'IfMatch', condition: 'old' } })
  })
})

describe('verified Google owner lookup', () => {
  it('preserves an unbound numeric legacy owner only when the container exists', async () => {
    storage.read.mockRejectedValueOnce({ code: 404 })
    storage.containerRead.mockResolvedValueOnce({ resource: { id: 'players' } })
    await expect(resolveGooglePlayerId(config, '123')).resolves.toBe('123')
    storage.read.mockRejectedValueOnce({ code: 404 })
    storage.containerRead.mockRejectedValueOnce({ code: 404 })
    await expect(resolveGooglePlayerId(config, '123')).rejects.toMatchObject({ code: 404 })
  })
  it('resolves a complete binding only when its durable identity is registered', async () => {
    storage.read.mockResolvedValueOnce({ resource: { id: 'google-identity', userId: '123', playerId: userId, state: 'bound' } })
      .mockResolvedValueOnce({ resource: { ...row, kind: 'registered', linkSubject: '123', _etag: 'e1' } })
    await expect(resolveGooglePlayerId(config, '123')).resolves.toBe(userId)
  })
  it('rejects a binding whose registered owner names another subject', async () => {
    storage.read.mockResolvedValueOnce({ resource: { id: 'google-identity', userId: '123', playerId: userId, state: 'bound' } })
      .mockResolvedValueOnce({ resource: { ...row, kind: 'registered', linkSubject: '456', _etag: 'e1' } })
    await expect(resolveGooglePlayerId(config, '123')).rejects.toThrow('not registered to this subject')
  })
  it('rejects incomplete bindings and unregistered targets', async () => {
    storage.read.mockResolvedValueOnce({ resource: { id: 'google-identity', userId: '123', playerId: userId, state: 'pending' } })
      .mockResolvedValueOnce({ resource: { id: 'google-identity', userId: '123', playerId: userId, state: 'bound' } })
      .mockResolvedValueOnce({ resource: { ...row, _etag: 'e1' } })
    await expect(resolveGooglePlayerId(config, '123')).rejects.toThrow('Invalid or incomplete')
    await expect(resolveGooglePlayerId(config, '123')).rejects.toThrow('not registered')
  })
})

it('never changes a purging identity back to active even with its current ETag', async () => {
  storage.read.mockResolvedValue({ resource: { ...row, state: 'purging', _etag: 'e3' } })
  await expect(replaceGuestIdentity(config, row, 'e3')).rejects.toThrow('Invalid guest identity transition.')
  expect(storage.replace).not.toHaveBeenCalled()
})

describe('guest activity admission', () => {
  it('does not rewrite a fresh guest or registered identity', async () => {
    storage.read.mockResolvedValueOnce({ resource: { ...row, _etag: 'e1' } })
      .mockResolvedValueOnce({ resource: { ...row, kind: 'registered', linkSubject: '123', _etag: 'e2' } })
      .mockResolvedValueOnce({ resource: { id: 'google-identity', userId: '123', playerId: userId, state: 'bound' } })
    await expect(authenticateGuestIdentity(config, userId, 123 + 60_000)).resolves.toBe('guest')
    await expect(authenticateGuestIdentity(config, userId, 123 + 30 * 24 * 60 * 60_000)).resolves.toBe('registered')
    expect(storage.replace).not.toHaveBeenCalled()
  })

  it('does not move a future activity timestamp backwards', async () => {
    storage.read.mockResolvedValue({ resource: { ...row, lastActiveAt: 5000, _etag: 'e1' } })
    await expect(authenticateGuestIdentity(config, userId, 1000)).resolves.toBe('guest')
    expect(storage.replace).not.toHaveBeenCalled()
  })

  it('updates activity at exactly the one-hour interval', async () => {
    storage.read.mockResolvedValue({ resource: { ...row, _etag: 'e1' } })
    storage.replace.mockResolvedValue({})
    await expect(authenticateGuestIdentity(config, userId, 123 + 60 * 60_000)).resolves.toBe('guest')
    expect(storage.replace).toHaveBeenCalledWith({ ...row, lastActiveAt: 123 + 60 * 60_000 }, { accessCondition: { type: 'IfMatch', condition: 'e1' } })
  })

  it('refreshes activity at the interval and protects an account at the cleanup boundary', async () => {
    const now = 123 + 30 * 24 * 60 * 60_000
    storage.read.mockResolvedValue({ resource: { ...row, _etag: 'e1' } })
    storage.replace.mockResolvedValue({})
    await expect(authenticateGuestIdentity(config, userId, now)).resolves.toBe('guest')
    expect(storage.replace).toHaveBeenCalledWith({ ...row, lastActiveAt: now }, { accessCondition: { type: 'IfMatch', condition: 'e1' } })
  })

  it('rejects admission when cleanup wins the conditional update', async () => {
    const now = 123 + 30 * 24 * 60 * 60_000
    storage.read.mockResolvedValueOnce({ resource: { ...row, _etag: 'e1' } })
      .mockResolvedValueOnce({ resource: { ...row, _etag: 'e1' } })
      .mockResolvedValueOnce({ resource: { ...row, state: 'purging', _etag: 'e2' } })
    storage.replace.mockRejectedValueOnce({ code: 412 })
    await expect(authenticateGuestIdentity(config, userId, now)).rejects.toMatchObject({ status: 401 })
    expect(storage.replace).toHaveBeenCalledTimes(1)
  })
})

it('rejects registered sessions when a replacement fences the old or new owner', async () => {
  storage.read.mockResolvedValueOnce({ resource: { ...row, kind: 'registered', linkSubject: '123', _etag: 'e1' } })
    .mockResolvedValueOnce({ resource: { id: 'google-identity', userId: '123', playerId: `guest_${'b'.repeat(32)}`, state: 'replacing' } })
    .mockResolvedValueOnce({ resource: { ...row, kind: 'registered', linkSubject: '123', _etag: 'e2' } })
    .mockResolvedValueOnce({ resource: { id: 'google-identity', userId: '123', playerId: userId, state: 'replacing' } })
  await expect(authenticateGuestIdentity(config, userId)).rejects.toMatchObject({ status: 401 })
  await expect(resolveAccountKind(config, userId)).rejects.toMatchObject({ status: 401 })
})
