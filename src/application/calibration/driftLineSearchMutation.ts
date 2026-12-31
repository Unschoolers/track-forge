import type { DriftLineInput, DriftLinePedals } from '@/domain/race/driftLineEvidence'
import type { DriftControls } from './driftPilot'
import { type DriftLineTrace, linePrefix, runLineCandidate, seedInput } from './driftLineSearchTrace'
import { editedSteering, type LineEdit } from '@/application/calibration/lineSearch'

function editedInput([steering, throttle, braking]: DriftLineInput, edit: LineEdit): DriftLineInput {
  if (edit.channel === 'brake') return [steering, throttle, !braking]
  if (edit.channel === 'power') return [steering, throttle === 1 ? 0 : 1, braking]
  return [editedSteering(steering, edit), throttle, braking]
}

/** Keep a distinct candidate for frontier selection, while sharing its exact trajectory. */
export function reuseClampedDriftSteering(trace: DriftLineTrace, edit: LineEdit): DriftLineTrace | undefined {
  if (edit.branch || edit.channel !== 'steering' || trace.run.status !== 'finished') return undefined
  const end = Math.min(edit.end, trace.inputs.length)
  for (let tick = edit.start; tick < end; tick++) {
    const steering = trace.inputs[tick]?.[0]
    if (steering === undefined || !Object.is(editedSteering(steering, edit), steering)) return undefined
  }
  return { ...trace }
}

/** Reuse the recorded suffix or let a feedback driver try a new exit. */
export function proposeLineEdit(trace: DriftLineTrace, pedals: DriftLinePedals, edit: LineEdit, driver: DriftControls): DriftLineTrace {
  const feedback = seedInput(driver, pedals)
  const prefix = linePrefix(trace, edit.start, pedals)
  return runLineCandidate(prefix, pedals, run => {
    const input = (edit.branch ? undefined : trace.inputs[run.ticks]) ?? feedback(run)
    return run.ticks < edit.end ? editedInput(input, edit) : input
  })
}
