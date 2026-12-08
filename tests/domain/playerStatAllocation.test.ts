import { describe, expect, it } from 'vitest'
import {
  createPlayerStatAllocation, transferPlayerStatPoint, PLAYER_ATTRIBUTES, PLAYER_STAT_BUDGET,
  DEFAULT_PLAYER_BUILDS, LEGACY_PLAYER_BUILDS, migrateLegacyPlayerBuilds,
} from '@/domain/race/playerStatAllocation'

const balanced = { speed: 6, acceleration: 6, handling: 6, braking: 6, offroad: 6 }

describe('player stat allocation', () => {
  it('copies and freezes a valid allocation', () => {
    const source = { ...balanced }
    const allocation = createPlayerStatAllocation(source)
    source.speed = 9
    expect(allocation).toEqual(balanced)
    expect(Object.isFrozen(allocation)).toBe(true)
  })

  it('transfers a point without altering the previous build or total', () => {
    const old = createPlayerStatAllocation(balanced)
    const next = transferPlayerStatPoint(old, 'braking', 'speed')
    expect(next).toEqual({ ...balanced, speed: 7, braking: 5 })
    expect(old).toEqual(balanced)
    expect(PLAYER_ATTRIBUTES.reduce((sum, attribute) => sum + next[attribute], 0)).toBe(PLAYER_STAT_BUDGET)
  })

  it('rejects malformed, fractional, missing, extra, or overspent values', () => {
    for (const input of [null, [], {}, { ...balanced, speed: '6' },
      { ...balanced, speed: NaN }, { ...balanced, speed: 6.5, braking: 5.5 },
      { ...balanced, speed: 11, braking: 1 }, { ...balanced, speed: 0, braking: 12 },
      { ...balanced, speed: 7 }, { ...balanced, nitro: 0 }]) {
      expect(() => createPlayerStatAllocation(input)).toThrow()
    }
  })

  it('starts every car at five with five points left and permits saving partial allocations', () => {
    for (const build of Object.values(DEFAULT_PLAYER_BUILDS)) {
      expect(Object.values(build)).toEqual([5, 5, 5, 5, 5])
      expect(createPlayerStatAllocation(build)).toEqual(build)
    }
    const custom = { ...LEGACY_PLAYER_BUILDS.red, speed: 10, braking: 6 }
    expect(migrateLegacyPlayerBuilds({ ...LEGACY_PLAYER_BUILDS, red: custom }))
      .toEqual({ ...DEFAULT_PLAYER_BUILDS, red: custom })
  })

  it('rejects a transfer that would exceed either bound', () => {
    const edge = createPlayerStatAllocation({ speed: 10, acceleration: 1, handling: 7, braking: 6, offroad: 6 })
    expect(() => transferPlayerStatPoint(edge, 'braking', 'speed')).toThrow(RangeError)
    expect(() => transferPlayerStatPoint(edge, 'acceleration', 'handling')).toThrow(RangeError)
    expect(() => transferPlayerStatPoint(edge, 'speed', 'speed')).toThrow(RangeError)
    expect(transferPlayerStatPoint(edge, 'speed', 'acceleration')).toEqual({ ...edge, speed: 9, acceleration: 2 })
  })
})
