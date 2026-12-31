import { applyDriftAutoThrottle } from '@/domain/race/driftAutoThrottle'
import { type DriftLineInput, type DriftLinePedals, validDriftLineInput } from '@/domain/race/driftLineEvidence'
import { type DriftRun, stepDriftRun } from '@/domain/race/driftRun'
import type { DriftControls } from './driftGarageInputs'

type LineInputSource = (run: DriftRun) => DriftLineInput

const CHECKPOINT_INTERVAL = 8

/** A clean prefix. Checkpoints contain full immutable solver state, not pose estimates. */
export interface DriftLineTrace {
  readonly run: DriftRun
  readonly inputs: readonly DriftLineInput[]
  readonly checkpoints: readonly DriftRun[]
}

export function emptyTrace(run: DriftRun): DriftLineTrace {
  return { run, inputs: [], checkpoints: [run] }
}

export function seedInput(profile: DriftControls, pedals: DriftLinePedals): LineInputSource {
  const drive = profile.begin()
  return run => {
    const { steering, throttle, braking } = drive(run)
    const requestedThrottle = pedals === 'auto' ? 1 : throttle
    const input = [steering, requestedThrottle, braking]
    if (!validDriftLineInput(input, pedals)) throw new Error(`Invalid input from Drift driver ${profile.name}`)
    return input
  }
}

function step(run: DriftRun, [steering, throttle, braking]: DriftLineInput, pedals: DriftLinePedals): DriftRun {
  const input = { steering, throttle, braking }
  return stepDriftRun(run, pedals === 'auto' ? applyDriftAutoThrottle(run, input) : input)
}

function isClean(run: DriftRun): boolean {
  return run.progress.inBounds && run.progress.attached && run.status !== 'dnf'
}

function assertFinite(run: DriftRun) {
  const { x, y, angle, vx, vy } = run.driver
  if (![x, y, angle, vx, vy, run.score.banked, run.progress.distance].every(Number.isFinite)) {
    throw new Error('Non-finite Drift line search state')
  }
}

/** Stop on the first invalid tick. Never put the invalid tick into a retained prefix. */
export function runLineCandidate(prefix: DriftLineTrace, pedals: DriftLinePedals, controls: LineInputSource): DriftLineTrace {
  let run = prefix.run
  const inputs = [...prefix.inputs]
  const checkpoints = [...prefix.checkpoints]
  while (run.status === 'driving') {
    const input = controls(run)
    const next = step(run, input, pedals)
    assertFinite(next)
    if (!isClean(next)) break
    inputs.push(input)
    run = next
    if (run.ticks % CHECKPOINT_INTERVAL === 0) checkpoints.push(run)
  }
  return { run, inputs, checkpoints }
}

/** Resume at an exact tick using the nearest previous checkpoint and original inputs. */
export function linePrefix(trace: DriftLineTrace, requestedTick: number, pedals: DriftLinePedals): DriftLineTrace {
  const tick = Math.min(requestedTick, trace.inputs.length)
  const checkpointCount = Math.floor(tick / CHECKPOINT_INTERVAL) + 1
  const checkpoints = trace.checkpoints.slice(0, checkpointCount)
  let run = checkpoints.at(-1)
  if (!run) throw new Error('Missing Drift line checkpoint')
  while (run.ticks < tick) {
    const input = trace.inputs[run.ticks]
    if (!input) throw new Error('Missing Drift line input')
    run = step(run, input, pedals)
  }
  return { run, inputs: trace.inputs.slice(0, tick), checkpoints }
}

export function finishResult({ run }: DriftLineTrace) {
  return run.status === 'finished' && run.score.banked > 0 ? {
    points: run.score.banked,
    finishTicks: run.ticks - 1 + (run.progress.finishFraction ?? 1),
    gates: run.progress.gate,
  } : null
}

/** Preserve a completion-oriented frontier even when no driver finishes with points.
 * Ties reward bankable progress and earlier arrival instead of waiting out the clock.
 */
export function selectFrontier(previous: DriftLineTrace, candidate: DriftLineTrace): DriftLineTrace {
  const left = previous.run
  const right = candidate.run
  if (left.progress.gate !== right.progress.gate) return right.progress.gate > left.progress.gate ? candidate : previous
  if (left.progress.distance !== right.progress.distance) return right.progress.distance > left.progress.distance ? candidate : previous
  const leftScore = left.score.banked + left.score.pending
  const rightScore = right.score.banked + right.score.pending
  if (leftScore !== rightScore) return rightScore > leftScore ? candidate : previous
  return right.ticks < left.ticks ? candidate : previous
}
