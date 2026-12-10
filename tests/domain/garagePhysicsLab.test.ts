import { describe, expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/model'
import { PLAYER_ATTRIBUTES, PLAYER_STAT_BUDGET, DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { PLAYER_TUNING_REVISION, resolvePlayerTuning } from '@/domain/race/playerTuning'
import { garageProbeBuilds } from '../../qa/lanes/garagePhysicsMatrix'
import { GARAGE_SURFACES, runGarageProbe, slipAngle } from '../../qa/lanes/garagePhysicsProbes'

import { probePlayer } from '../../qa/lanes/balancePlayerProbes'

describe('garage physics lab', () => {
  it('excludes near-stationary slip without treating it as zero', () => {
    const vehicle = probePlayer('blue', 'street', 5)
    expect(slipAngle({ ...vehicle, angle: Math.PI / 2 })).toBeNull()
    const moving = probePlayer('blue', 'street', 50)
    expect(slipAngle({ ...moving, angle: Math.PI / 2 })).toBeCloseTo(Math.PI / 2)
    expect(slipAngle(moving)).toBe(0)
  })

  it.each(CAR_IDS)('sweeps every point legally while holding donors fixed for %s', car => {
    const builds = garageProbeBuilds(car)
    expect(builds).toHaveLength(51)
    expect(builds[0]?.allocation).toEqual(DEFAULT_PLAYER_BUILDS[car])
    for (const attribute of PLAYER_ATTRIBUTES) {
      const sweep = builds.filter(build => build.attribute === attribute)
      expect(sweep.map(build => build.points)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
      for (const build of sweep) {
        expect(build.allocation[attribute]).toBe(build.points)
        expect(Object.values(build.allocation).reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(PLAYER_STAT_BUDGET)
        for (const donor of PLAYER_ATTRIBUTES.filter(key => key !== attribute)) {
          expect(build.allocation[donor]).toBe(sweep[0]?.allocation[donor])
        }
      }
    }
  })

  it.each(GARAGE_SURFACES)('measures repeatable finite physical results on %s', surface => {
    const physics = resolvePlayerTuning('blue', { revision: PLAYER_TUNING_REVISION, allocation: DEFAULT_PLAYER_BUILDS.blue })
    const probe = runGarageProbe('blue', surface, physics)
    expect(runGarageProbe('blue', surface, physics)).toEqual(probe)
    expect(probe.straight.maxSpeed).toBeGreaterThan(0)
    expect(probe.straight.maxSpeed).toBeGreaterThanOrEqual(probe.straight.finalSpeed)
    expect(probe.straight.secondsToSpeed).toHaveLength(3)
    expect(probe.braking.low.distance).toBeGreaterThan(0)
    expect(probe.braking.high.distance).toBeGreaterThan(probe.braking.low.distance)
    expect(probe.braking.high.finalRotationDegrees).toBeCloseTo(0, 8)
    expect(probe.handling.low.seconds).toBe(5)
    expect(probe.handling.high.totalRotationDegrees).toBeGreaterThan(0)
    expect(probe.transition.speeds).toHaveLength(3)
  })

  it('observes braking upgrades in stopping distance rather than a theoretical coefficient', () => {
    const sweep = garageProbeBuilds('blue').filter(build => build.attribute === 'braking')
    const measure = (points: number) => {
      const build = sweep.find(row => row.points === points)
      if (!build) throw new Error('Missing brake sweep')
      return runGarageProbe('blue', 'street', resolvePlayerTuning('blue', {
        revision: PLAYER_TUNING_REVISION, allocation: build.allocation,
      }))
    }
    const weak = measure(1)
    const strong = measure(10)
    expect(weak.braking.high.stopped).toBe(true)
    expect(strong.braking.high.stopped).toBe(true)
    expect(strong.braking.high.distance).toBeLessThan(weak.braking.high.distance)
    expect(strong.straight).toEqual(weak.straight)
  })
})
