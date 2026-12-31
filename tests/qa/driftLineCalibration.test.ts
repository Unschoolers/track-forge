// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import { DRIFT_LINE_HOLDOUT_COUNT, DRIFT_LINE_RULES, driftLineCourseKey, type replayDriftLine, type DriftLineWitness } from '@/domain/race/driftLineEvidence'
import { evaluateDriftLineHoldout } from '@/domain/race/driftLineHoldout'
import { sprint } from '@/domain/race/driftLayouts'
import { adaptiveDriftControls, sprintTraces } from '../../qa/lanes/driftGarageInputs'
import type { discoverDriftLine } from '../../qa/lanes/driftLineSearch'
import { searchProfiles } from '../../qa/lanes/driftSearchProfiles'
import { buildDriftLineCalibrationReport, calibrationSeeds } from '../../qa/optimization/driftLineCalibrationReport'
import { driftReferencePresets } from '../../qa/optimization/driftReferenceReport'

const options = { revision: 'test', car: 'blue', build: DEFAULT_DRIFT_BUILD, budget: 2 } as const
const witness: DriftLineWitness = {
  points: 100, gates: 4, finishTicks: 2.5,
  inputs: [[0.2, 1, false], [0.5, 1, true], [-1, 1, false]],
}

const emptySearch: typeof discoverDriftLine = (_layout, _car, _build, _pedals, { budget }) => ({
  attempts: budget, bestSeedPoints: null, convergence: Array.from({ length: budget }, () => 0), best: null,
})

const winningSearch: typeof discoverDriftLine = (_layout, _car, _build, _pedals, { budget }) => ({
  attempts: budget, bestSeedPoints: 100, convergence: Array.from({ length: budget }, () => 100), best: witness,
})

it('seeds exact preset geometry with timed traces but never reuses them on a changed clock or route', () => {
  const generic = [...adaptiveDriftControls, ...searchProfiles]
  expect(calibrationSeeds(sprint)).toEqual([...sprintTraces, ...generic])
  expect(calibrationSeeds({ ...sprint, seconds: sprint.seconds + 1 })).toEqual(generic)
  expect(calibrationSeeds({ ...sprint, points: sprint.points.toReversed() })).toEqual(generic)
})

it('freezes a single car and setup, discovers both pedal modes and withholds failed references', () => {
  const search = vi.fn(emptySearch)
  const report = buildDriftLineCalibrationReport(driftReferencePresets, options, search)
  expect(report).toMatchObject({ version: 1, rules: DRIFT_LINE_RULES, ...options })
  expect(search.mock.calls.map(([, car, build, mode, { budget }]) => [car, build, mode, budget])).toEqual([
    ['blue', DEFAULT_DRIFT_BUILD, 'manual', 2], ['blue', DEFAULT_DRIFT_BUILD, 'auto', 2],
    ['blue', DEFAULT_DRIFT_BUILD, 'manual', 2], ['blue', DEFAULT_DRIFT_BUILD, 'auto', 2],
  ])
  for (const course of report.courses) {
    expect(course.courseKey).toBe(driftLineCourseKey(course.layout))
    expect(course.manual).toEqual({ attempts: 2, best: null, bestSeedPoints: null, convergence: [0, 0], holdout: null })
    expect(course.auto).toEqual(course.manual)
  }
})

it('freezes the clean winner, independently replays it, and charges failed holdouts zero', () => {
  let perturbation = 0
  const replay: typeof replayDriftLine = (_layout, _car, _build, _mode, inputs) => {
    if (inputs === witness.inputs) return witness
    return perturbation++ % 2 ? null : { ...witness, points: 200 }
  }
  const report = buildDriftLineCalibrationReport([driftReferencePresets[0]], options, winningSearch, replay)
  for (const mode of [report.courses[0]?.manual, report.courses[0]?.auto]) {
    expect(mode?.best).toEqual(witness)
    expect(mode?.holdout).toEqual({
      points: Array.from({ length: DRIFT_LINE_HOLDOUT_COUNT }, (_, index) => index % 2 ? 0 : 200),
      mean: 100, finishes: DRIFT_LINE_HOLDOUT_COUNT / 2,
    })
  }
})

it('rejects a witness whose clean replay disagrees with discovery, instead of publishing mismatched points', () => {
  expect(() => buildDriftLineCalibrationReport([driftReferencePresets[0]], options, winningSearch,
    () => ({ ...witness, points: 101 }))).toThrow('failed exact replay')
})

it('perturbs only steering and brake timing, never the original controls or throttle mode', () => {
  const scope = { layout: sprint, car: options.car, build: options.build }
  const replay = vi.fn<typeof replayDriftLine>(() => witness)
  expect(evaluateDriftLineHoldout(scope, 'auto', witness.inputs, replay)).toMatchObject({
    mean: 100, finishes: DRIFT_LINE_HOLDOUT_COUNT,
  })
  const variants = replay.mock.calls.map(call => call[4])
  expect(variants).toHaveLength(DRIFT_LINE_HOLDOUT_COUNT)
  expect(variants.every(inputs => inputs.every(([steering, throttle]) => Math.abs(steering) <= 1 && throttle === 1))).toBe(true)
  expect(variants[0]?.[1]?.[0]).toBeCloseTo(0.5 * 0.985)
  expect(variants[8]?.map(input => input[2])).toEqual([true, false, false])
  expect(witness.inputs).toEqual([[0.2, 1, false], [0.5, 1, true], [-1, 1, false]])
})

it('rejects empty course lists, illegal budgets and illegal point allocations', () => {
  expect(() => buildDriftLineCalibrationReport([], options, emptySearch)).toThrow('course count')
  expect(() => buildDriftLineCalibrationReport(driftReferencePresets, { ...options, budget: 0 }, emptySearch)).toThrow('budget')
  expect(() => buildDriftLineCalibrationReport(driftReferencePresets, { ...options, budget: 2001 }, emptySearch)).toThrow('budget')
  expect(() => buildDriftLineCalibrationReport(driftReferencePresets, { ...options, build: { ...options.build, steering: 10 } }, emptySearch)).toThrow('exceed')
})

it('discovers a real clean S-bend witness and produces a reproducible report', () => {
  const run = () => buildDriftLineCalibrationReport([driftReferencePresets[0]], { ...options, budget: 8 })
  const report = run()
  const course = report.courses[0]
  const best = course?.manual.best
  expect(best?.points).toBeGreaterThan(0)
  expect(course?.manual.holdout?.points).toHaveLength(DRIFT_LINE_HOLDOUT_COUNT)
  expect(run()).toEqual(report)
})
