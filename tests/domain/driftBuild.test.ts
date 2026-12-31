import { describe, expect, it } from 'vitest'
import {
  createDriftBuild,
  createDriftBuilds,
  DEFAULT_DRIFT_BUILD,
  DEFAULT_DRIFT_BUILDS,
} from '@/domain/race/driftBuild'

describe('drift allocations', () => {
  it('provides immutable defaults for each car', () => {
    expect(DEFAULT_DRIFT_BUILD).toEqual({ steering: 5, rearGrip: 5, power: 5, braking: 5 })
    expect(DEFAULT_DRIFT_BUILDS.blue).toBe(DEFAULT_DRIFT_BUILD)
    expect(Object.isFrozen(DEFAULT_DRIFT_BUILDS)).toBe(true)
  })

  it('copies valid underspent allocations and rejects invalid budgets or shapes', () => {
    const source = { steering: 4, rearGrip: 5, power: 5, braking: 5 }
    const build = createDriftBuild(source)
    source.steering = 10
    expect(build.steering).toBe(4)
    expect(Object.isFrozen(build)).toBe(true)
    expect(() => createDriftBuild({ ...build, braking: 7 })).toThrow(RangeError)
    expect(() => createDriftBuild({ ...build, extra: 1 })).toThrow(TypeError)
    expect(() => createDriftBuild({ ...build, power: 1.5 })).toThrow(RangeError)
    expect(() => createDriftBuild({ ...build, power: 0 })).toThrow(RangeError)
  })

  it('requires exactly one valid allocation for each car', () => {
    const builds = createDriftBuilds(DEFAULT_DRIFT_BUILDS)
    expect(builds).toEqual(DEFAULT_DRIFT_BUILDS)
    expect(builds).not.toBe(DEFAULT_DRIFT_BUILDS)
    expect(() => createDriftBuilds({ ...DEFAULT_DRIFT_BUILDS, purple: DEFAULT_DRIFT_BUILD })).toThrow(TypeError)
    expect(() => createDriftBuilds({ ...DEFAULT_DRIFT_BUILDS, red: null })).toThrow(TypeError)
  })
})
