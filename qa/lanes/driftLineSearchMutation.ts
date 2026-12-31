import type { DriftLineInput, DriftLinePedals } from '@/domain/race/driftLineEvidence'
import type { DriftControls } from './driftGarageInputs'
import { type DriftLineTrace, linePrefix, runLineCandidate, seedInput } from './driftLineSearchTrace'
import { editedSteering, type LineEdit } from '@/application/calibration/lineSearch'

function editedInput([steering, throttle, braking]: DriftLineInput, edit: LineEdit): DriftLineInput {
  if (edit.channel === 'brake') return [steering, throttle, !braking]
  if (edit.channel === 'power') return [steering, throttle === 1 ? 0 : 1, braking]
  return [editedSteering(steering, edit), throttle, braking]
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
