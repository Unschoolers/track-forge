// @vitest-environment node
import { expect, it } from 'vitest'
import { lineSteeringCorrection, type LinePose, probeLineSensitivity } from '../../qa/lanes/lineSensitivity'

it('probes four rounded zero-based positions, negative then positive for exactly six ticks', () => {
  const edits: Array<{ readonly tick: number; readonly steering: number }[]> = []
  const summary = probeLineSensitivity(edit => {
    edits.push(Array.from({ length: 31 }, (_, tick) => ({ tick, steering: edit(tick, 0) })).filter(({ steering }) => steering !== 0))
    return edits.length % 2 ? 100 : null
  }, 31)
  expect(edits.map(edit => edit.map(({ tick }) => tick))).toEqual([6, 12, 19, 25].flatMap(start =>
    Array.from({ length: 2 }, () => Array.from({ length: 6 }, (_, index) => start + index))))
  expect(edits.map(edit => edit.map(({ steering }) => steering))).toEqual(Array.from({ length: 4 }, () =>
    [Array.from({ length: 6 }, () => -0.12), Array.from({ length: 6 }, () => 0.12)]).flat())
  expect(summary).toEqual({ trials: 8, finishes: 4, results: [100, null, 100, null, 100, null, 100, null] })
})

it('clamps disturbance steering to the valid control range and preserves other ticks', () => {
  const samples: number[][] = []
  probeLineSensitivity(edit => {
    samples.push([edit(0, 0.95), edit(2, -0.95), edit(2, 0.95)])
    return 1
  }, 10)
  expect(samples[0]).toEqual([0.95, -1, 0.83])
  expect(samples[1]).toEqual([0.95, -0.83, 1])
})

it('rejects invalid tick counts without invoking a trial', () => {
  for (const ticks of [0, -1, 1.5, NaN, Infinity]) {
    expect(() => probeLineSensitivity(() => { throw new Error('unexpected trial') }, ticks)).toThrow('positive tick count')
  }
})

const pose: LinePose = { x: 0, y: 0, vx: 1, vy: 0, angle: 0, yawRate: 0 }

it('corrects heading, cross-track error and yaw rate using the target velocity heading', () => {
  expect(lineSteeringCorrection(pose, pose)).toBe(0)
  const target = { ...pose, x: 20, y: 10, vx: 0, vy: 1, angle: 0.1, yawRate: 0.3 }
  const actual = { ...pose, x: 5, y: 3, angle: -0.1, yawRate: -0.2 }
  expect(lineSteeringCorrection(target, actual)).toBeCloseTo(2.5 * 0.2 - 0.017 * 15 + 0.22 * 0.5, 12)
})

it('uses the shortest turn across the angular seam and leaves clamping to the caller', () => {
  expect(lineSteeringCorrection({ ...pose, angle: -Math.PI + 0.1 }, { ...pose, angle: Math.PI - 0.1 })).toBeCloseTo(0.5, 12)
  expect(lineSteeringCorrection({ ...pose, y: 1000 }, pose)).toBeCloseTo(17, 12)
})
