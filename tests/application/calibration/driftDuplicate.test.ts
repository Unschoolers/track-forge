// @vitest-environment node
import { expect, it } from 'vitest'
import { discoverDriftLine } from '@/application/calibration/driftLineSearch'
import { proposeLineEdit, reuseClampedDriftSteering } from '@/application/calibration/driftLineSearchMutation'
import { emptyTrace, restoreDriftLineTrace, runLineCandidate, seedInput } from '@/application/calibration/driftLineSearchTrace'
import type { LineEdit } from '@/application/calibration/lineSearch'
import { restoreDriftLineInputs, saveDriftLineSeed } from '@/application/calibration/lineSearchCheckpoint'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import { road, sprint } from '@/domain/race/driftLayouts'
import { startDriftRun } from '@/domain/race/driftRun'
import { mergeLineQuality } from '@/domain/race/lineQuality'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { sprintTraces } from '../../../qa/lanes/driftGarageInputs'

function sprintReference() {
  const driver = sprintTraces.find(profile => profile.name === 'reference')
  if (!driver) throw new Error('Missing sprint reference')
  const layout = road(sprint)
  const attempt = (seconds: number) => startDriftRun(layout, 'blue', sprint.laps, seconds)
  const controls = seedInput(driver, 'manual')
  const { run } = runLineCandidate(emptyTrace(attempt(sprint.seconds)), 'manual', controls)
  if (run.status !== 'finished') throw new Error('Sprint reference did not finish')
  const finish = run.ticks - 1 + (run.progress.finishFraction ?? 1)
  const seconds = Math.floor(finish * RACE_TICK_SECONDS) + 1
  const start = attempt(seconds)
  const trace = runLineCandidate(emptyTrace(start), 'manual', seedInput(driver, 'manual'))
  return { driver, seconds, start, trace }
}

function steeringEdit(start: number, delta: number, branch = false): LineEdit {
  return { start, end: start + 12, delta, branch, channel: 'steering' }
}

it.each([1, -1])('reuses a finished trajectory when steering stays clamped at %i', side => {
  const { trace, driver } = sprintReference()
  const start = trace.inputs.findIndex(([steering]) => steering === side)
  expect(start).toBeGreaterThan(0)
  const edit = steeringEdit(start, side * 0.35)
  const candidate = reuseClampedDriftSteering(trace, edit)
  expect(candidate).not.toBe(trace)
  expect(candidate?.run).toBe(trace.run)
  expect(candidate?.inputs).toBe(trace.inputs)
  expect(candidate).toEqual(proposeLineEdit(trace, 'manual', edit, driver))
})

it('runs a real candidate when the steering changes or the suffix branches', () => {
  const { trace, driver } = sprintReference()
  const changed = steeringEdit(0, 0.35)
  expect(reuseClampedDriftSteering(trace, changed)).toBeUndefined()
  expect(proposeLineEdit(trace, 'manual', changed, driver).inputs[0]?.[0]).toBe(0.35)
  const start = trace.inputs.findIndex(([steering]) => steering === 1)
  expect(reuseClampedDriftSteering(trace, steeringEdit(start, 0.35, true))).toBeUndefined()
})

it('preserves narrow-finish evidence and counts clamped duplicates across continuation', () => {
  const { start, trace, seconds, driver } = sprintReference()
  const restored = restoreDriftLineTrace(start, 'manual', restoreDriftLineInputs(saveDriftLineSeed(trace), 'manual'))
  const tick = restored.inputs.findIndex(([steering]) => steering === -1)
  const duplicate = reuseClampedDriftSteering(restored, steeringEdit(tick, -0.35))
  expect(duplicate?.observations).toEqual([expect.objectContaining({ kind: 'narrow-margin' })])

  const course = { ...sprint, seconds }
  const options = { seeds: [driver], continuation: null }
  const first = discoverDriftLine(course, 'blue', DEFAULT_DRIFT_BUILD, 'manual', { ...options, budget: 16 })
  const resumed = discoverDriftLine(course, 'blue', DEFAULT_DRIFT_BUILD, 'manual', { seeds: [driver], continuation: first.checkpoint ?? null, budget: 32 })
  const full = discoverDriftLine(course, 'blue', DEFAULT_DRIFT_BUILD, 'manual', { ...options, budget: 48 })
  expect(full.quality.duplicates).toBeGreaterThan(0)
  expect(mergeLineQuality(first.quality, resumed.quality)).toEqual(full.quality)
  expect(resumed.checkpoint).toEqual(full.checkpoint)
  expect(resumed.best).toEqual(full.best)
})
