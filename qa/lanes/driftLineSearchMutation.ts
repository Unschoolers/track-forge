import { clamp } from '@/domain/geometry/math'
import type { DriftLineInput, DriftLinePedals } from '@/domain/race/driftLineEvidence'
import { adaptiveDriftControls, type DriftControls } from './driftGarageInputs'
import { type DriftLineTrace, linePrefix, runLineCandidate, seedInput } from './driftLineSearchTrace'

interface EditContext {
  readonly random: { next(): number }
  readonly attempt: number
  readonly seeds: readonly DriftControls[]
}

type Edit = (input: DriftLineInput) => DriftLineInput

const COARSE_WINDOWS = [12, 24, 48] as const
const FINE_WINDOWS = [2, 4, 8] as const
const STEERING_DELTAS = { coarse: 0.35, fine: 0.12 } as const
const BRANCH_EVERY = 3
const FAILURE_LOOKBACK = 180
const LOCAL_BRANCH_SHARE = 0.75

function choose<T>(random: EditContext['random'], values: readonly T[]): T {
  const selected = values[Math.floor(random.next() * values.length)]
  if (selected === undefined) throw new Error('Empty Drift line search portfolio')
  return selected
}

function mutation(pedals: DriftLinePedals, random: EditContext['random'], coarse: boolean): Edit {
  const magnitude = coarse ? STEERING_DELTAS.coarse : STEERING_DELTAS.fine
  const delta = choose(random, [-magnitude, magnitude])
  const steering: Edit = ([value, throttle, braking]) => [clamp(value + delta, -1, 1), throttle, braking]
  const brake: Edit = ([value, throttle, braking]) => [value, throttle, !braking]
  const throttle: Edit = ([value, power, braking]) => [value, power === 1 ? 0 : 1, braking]
  // More steering than pedal edits; both manual and auto explore steering and braking.
  const edits = [steering, steering, brake]
  if (pedals === 'manual') edits.push(throttle)
  return choose(random, edits)
}

function chooseStart(trace: DriftLineTrace, random: EditContext['random'], branch: boolean): number {
  const lastTick = Math.max(0, trace.inputs.length - 1)
  // Salvage promising near-misses by replacing the suffix before the invalid tick.
  if (branch && trace.run.status !== 'finished' && random.next() < LOCAL_BRANCH_SHARE) {
    const minimum = Math.max(0, lastTick - FAILURE_LOOKBACK)
    return minimum + Math.floor(random.next() * (lastTick - minimum + 1))
  }
  return Math.floor(random.next() * (lastTick + 1))
}

/** Alternate open-loop edits and feedback-driven suffix replacement. Both can change
 * the actual line instead of merely selecting a fixed controller or build.
 */
export function proposeLineEdit(trace: DriftLineTrace, pedals: DriftLinePedals,
  { random, attempt, seeds }: EditContext): DriftLineTrace {
  const branch = attempt % BRANCH_EVERY === 0 || trace.inputs.length === 0
  const coarse = attempt % 2 === 0
  const start = chooseStart(trace, random, branch)
  const duration = choose(random, coarse ? COARSE_WINDOWS : FINE_WINDOWS)
  const edit = mutation(pedals, random, coarse)
  const feedback = seedInput(choose(random, [...adaptiveDriftControls, ...seeds]), pedals)
  const prefix = linePrefix(trace, start, pedals)
  return runLineCandidate(prefix, pedals, run => {
    const input = (branch ? undefined : trace.inputs[run.ticks]) ?? feedback(run)
    return run.ticks < start + duration ? edit(input) : input
  })
}
