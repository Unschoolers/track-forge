// @vitest-environment node
import { expect, it } from 'vitest'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import { replayDriftLine } from '@/domain/race/driftLineEvidence'
import { circuit, sprint } from '@/domain/race/driftLayouts'
import { adaptiveDriftControls, circuitTraces, type DriftControls, sprintTraces } from '../../qa/lanes/driftGarageInputs'
import { discoverDriftLine } from '../../qa/lanes/driftLineSearch'

const reference = sprintTraces.filter(trace => trace.name === 'reference')
const stalled: DriftControls = { name: 'stalled', begin: () => () => ({ steering: 0, throttle: 0, braking: false }) }

it('retains an exact scoring seed and spends every additional attempt on a deterministic line search', () => {
  const one = discoverDriftLine(sprint, 'blue', DEFAULT_DRIFT_BUILD, 'manual', { budget: 1, seeds: reference })
  expect(one.best?.points).toBeGreaterThan(0)
  expect(one.bestSeedPoints).toBe(one.best?.points)
  const options = { budget: 18, seeds: reference }
  const result = discoverDriftLine(sprint, 'blue', DEFAULT_DRIFT_BUILD, 'manual', options)
  expect(result).toEqual(discoverDriftLine(sprint, 'blue', DEFAULT_DRIFT_BUILD, 'manual', options))
  expect(result.attempts).toBe(options.budget)
  expect(result.bestSeedPoints).toBe(one.bestSeedPoints)
  expect(result.convergence).toHaveLength(options.budget)
  expect(result.convergence[0]).toBe(one.best?.points)
  expect(result.convergence).toEqual([...result.convergence].sort((a, b) => a - b))
  const best = result.best
  if (!best) throw new Error('Lost the scoring seed')
  expect(replayDriftLine(sprint, 'blue', DEFAULT_DRIFT_BUILD, 'manual', best.inputs)).toEqual({
    points: best.points, finishTicks: best.finishTicks, gates: best.gates,
  })
  expect(best.points).toBeGreaterThanOrEqual(one.best?.points ?? 0)
})

it('finds a clean line on a non-preset course from a non-scoring seed', () => {
  const layout = { ...sprint, seconds: sprint.seconds + 1 }
  const options = { budget: 64, seeds: [stalled] }
  const result = discoverDriftLine(layout, 'blue', DEFAULT_DRIFT_BUILD, 'manual', options)
  expect(result.attempts).toBe(options.budget)
  expect(result.bestSeedPoints).toBeNull()
  expect(result.convergence[0]).toBe(0)
  const best = result.best
  if (!best) throw new Error('Search failed to find a clean scoring line')
  expect(best.points).toBeGreaterThan(0)
  expect(replayDriftLine(layout, 'blue', DEFAULT_DRIFT_BUILD, 'manual', best.inputs)).toEqual({
    points: best.points, finishTicks: best.finishTicks, gates: best.gates,
  })
})

it('improves the best known automatic-pedal circuit seed using only legal full pedal requests', () => {
  const seeds = [...circuitTraces, ...adaptiveDriftControls]
  const result = discoverDriftLine(circuit, 'blue', DEFAULT_DRIFT_BUILD, 'auto', { budget: 128, seeds })
  const best = result.best
  if (!best) throw new Error('Search lost a valid automatic-pedal line')
  expect(result.bestSeedPoints).toBeGreaterThan(0)
  expect(best.points).toBeGreaterThan(result.bestSeedPoints ?? 0)
  expect(best.inputs.every(([, throttle]) => throttle === 1)).toBe(true)
  expect(replayDriftLine(circuit, 'blue', DEFAULT_DRIFT_BUILD, 'auto', best.inputs)).toEqual({
    points: best.points, finishTicks: best.finishTicks, gates: best.gates,
  })
  expect(result.attempts).toBe(128)
})

it.each([0, -1, 1.5, NaN, 2001])('rejects unsupported attempt budget %s', budget => {
  expect(() => discoverDriftLine(sprint, 'blue', DEFAULT_DRIFT_BUILD, 'manual', { budget, seeds: reference })).toThrow(RangeError)
})
