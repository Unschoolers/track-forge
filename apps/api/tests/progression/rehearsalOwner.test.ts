import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FORGE_PASS } from '../../../../src/domain/progression/winterEdition.js'
import type { ApiConfig } from '../../src/infrastructure/config.js'

const identity = vi.hoisted(() => ({
  read: vi.fn(), resolve: vi.fn(), owner: vi.fn(),
}))
vi.mock('../../src/auth/identityStore.js', () => ({
  readGuestIdentity: identity.read, resolveGooglePlayerId: identity.resolve,
}))
vi.mock('../../src/admin/adminIdentity.js', () => ({ isCupPracticeOwner: identity.owner }))

import { isRehearsalOwner, ownerSeasonAccess, requireRehearsalOwner } from '../../src/progression/rehearsalOwner.js'

const config: ApiConfig = { cosmosEndpoint: 'https://example.test/', databaseId: 'test', googleClientId: 'test' }
const playerId = `guest_${'a'.repeat(32)}`
const legacy = { userId: '123', kind: 'registered' } as const
const linked = { userId: playerId, kind: 'registered' } as const

beforeEach(() => {
  vi.resetAllMocks()
  identity.owner.mockImplementation((subject: string) => subject === '123')
  identity.resolve.mockImplementation(async (_config: ApiConfig, subject: string) => subject)
})

describe('season owner policy', () => {
  it('accepts an authenticated legacy owner without a linked identity lookup', async () => {
    await expect(isRehearsalOwner(config, legacy)).resolves.toBe(true)
    expect(identity.read).not.toHaveBeenCalled()
    expect(identity.resolve).not.toHaveBeenCalled()
  })

  it('resolves the Google subject of an active registered linked player', async () => {
    identity.read.mockResolvedValue({ userId: playerId, kind: 'registered', state: 'active', linkSubject: '123' })
    identity.resolve.mockResolvedValue(playerId)
    await expect(isRehearsalOwner(config, linked)).resolves.toBe(true)
    expect(identity.resolve).toHaveBeenCalledWith(config, '123')
    identity.resolve.mockResolvedValueOnce('123')
    await expect(isRehearsalOwner(config, linked)).resolves.toBe(false)
  })

  it('rejects guests, malformed IDs, unbound, inactive and non-owner accounts', async () => {
    await expect(isRehearsalOwner(config, { ...linked, kind: 'guest' })).resolves.toBe(false)
    await expect(isRehearsalOwner(config, { ...legacy, userId: 'invalid' })).resolves.toBe(false)
    for (const row of [null, { kind: 'guest', state: 'active' },
      { kind: 'registered', state: 'purging', linkSubject: '123' },
      { kind: 'registered', state: 'active', linkSubject: '456' }]) {
      identity.read.mockResolvedValueOnce(row)
      await expect(isRehearsalOwner(config, linked)).resolves.toBe(false)
    }
    await expect(requireRehearsalOwner(config, { ...legacy, userId: '456' })).rejects.toMatchObject({ status: 403 })
    expect(identity.resolve).not.toHaveBeenCalled()
  })

  it('fails closed on identity storage errors', async () => {
    identity.read.mockRejectedValueOnce(new Error('offline'))
    await expect(requireRehearsalOwner(config, linked)).rejects.toThrow('offline')
    identity.read.mockResolvedValueOnce({ kind: 'registered', state: 'active', linkSubject: '123' })
    identity.resolve.mockRejectedValueOnce(new Error('binding unavailable'))
    await expect(isRehearsalOwner(config, linked)).rejects.toThrow('binding unavailable')
  })

  it('keeps owner premium after launch while ending rehearsal availability at launch', async () => {
    await expect(ownerSeasonAccess(config, legacy, FORGE_PASS.startsAt - 1))
      .resolves.toEqual({ ownerPremium: true, rehearsalAvailable: true })
    await expect(ownerSeasonAccess(config, legacy, FORGE_PASS.startsAt)).resolves.toEqual({ ownerPremium: true })
    await expect(ownerSeasonAccess(config, legacy, FORGE_PASS.endsAt)).resolves.toEqual({ ownerPremium: true })
    await expect(ownerSeasonAccess(config, { ...legacy, userId: '456' }, FORGE_PASS.startsAt - 1)).resolves.toEqual({})
    await expect(ownerSeasonAccess(config, legacy, NaN)).rejects.toThrow('Invalid season access time.')
  })
})
