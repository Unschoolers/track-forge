import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ApiConfig } from '../../src/infrastructure/config.js'

const { resolveAccountKind } = vi.hoisted(() => ({ resolveAccountKind: vi.fn() }))
vi.mock('../../src/auth/identityStore.js', () => ({ resolveAccountKind }))

import { canEarnSeasonalAvatar, requireRegisteredReward } from '../../src/progression/rewardEligibility.js'

const config = {} as ApiConfig

describe('restricted reward eligibility', () => {
  beforeEach(() => resolveAccountKind.mockReset())

  it('defers seasonal avatar progress for guests', () => {
    expect(canEarnSeasonalAvatar('guest')).toBe(false)
    expect(canEarnSeasonalAvatar('registered')).toBe(true)
  })

  it('denies guests and allows registered players, including upgraded IDs', async () => {
    resolveAccountKind.mockResolvedValueOnce('guest').mockResolvedValueOnce('registered')
    await expect(requireRegisteredReward(config, 'guest_same_id')).rejects.toMatchObject({ status: 403 })
    await expect(requireRegisteredReward(config, 'guest_same_id')).resolves.toBeUndefined()
    expect(resolveAccountKind).toHaveBeenCalledTimes(2)
  })

  it('propagates identity lookup failures without granting', async () => {
    resolveAccountKind.mockRejectedValueOnce(new Error('identity unavailable'))
    await expect(requireRegisteredReward(config, 'guest_same_id')).rejects.toThrow('identity unavailable')
  })
})
