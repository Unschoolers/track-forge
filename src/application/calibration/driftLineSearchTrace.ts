import { DRIFT_HALF_WIDTH } from '@/domain/race/driftCourse'
import { applyDriftAutoThrottle } from '@/domain/race/driftAutoThrottle'
import { type DriftLineInput, type DriftLinePedals, validDriftLineInput } from '@/domain/race/driftLineEvidence'
import { type DriftRun, stepDriftRun } from '@/domain/race/driftRun'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { type LineQualityObservation, lineQualityPercent } from '@/domain/race/lineQuality'
import { driftSplit, type DriftSplit } from './checkpointRetry'
import type { DriftControls } from './driftPilot'

type LineInputSource = (run: DriftRun) => DriftLineInput

const CHECKPOINT_INTERVAL = 8
const NARROW_FINISH_SECONDS = 2

/** A clean prefix. Checkpoints contain full immutable solver state, not pose estimates. */
export interface DriftLineTrace {
  readonly splits: readonly DriftSplit[]
  readonly run: DriftRun
  readonly inputs: readonly DriftLineInput[]
  readonly checkpoints: readonly DriftRun[]
  readonly stoppedOn?: DriftLineInput
  readonly observations?: readonly LineQualityObservation[]
}

export function emptyTrace(run: DriftRun): DriftLineTrace {
  return { run, splits: [], inputs: [], checkpoints: [run] }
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

export function driftFurthest(run: DriftRun): number {
  const length = run.course.length * run.course.laps
  return lineQualityPercent(run.progress.finished ? length : run.progress.distance, length)
}

function pendingGate(run: DriftRun) {
  const perLap = run.course.gates.length - 1
  const gate = run.progress.gate % perLap + 1
  const pending = run.course.gates[gate]
  if (!pending) return undefined
  return { gate, distance: pending.distance + Math.floor(run.progress.gate / perLap) * run.course.length }
}

function missedGate(before: DriftRun, after: DriftRun): LineQualityObservation | undefined {
  if (!after.progress.attached || after.progress.finished ||
    after.progress.routeDistance - after.progress.distance <= DRIFT_HALF_WIDTH) return undefined
  const pending = pendingGate(after)
  if (!pending) return undefined
  const threshold = pending.distance + DRIFT_HALF_WIDTH
  // Advance well beyond the actual pending stripe while continuously attached.
  // A nearby crossing, stalled driver or detached projection is insufficient evidence.
  if (before.progress.routeDistance > threshold || after.progress.routeDistance <= threshold) return undefined
  const position = lineQualityPercent(pending.distance, after.course.length * after.course.laps)
  return { kind: 'missed-gate', fromPercent: position, toPercent: position, gate: pending.gate }
}

function invalidTick(before: DriftRun, after: DriftRun): LineQualityObservation {
  const routeExit = !after.progress.inBounds || !after.progress.attached
  const position = driftFurthest(routeExit ? before : after)
  const gate = routeExit ? undefined : pendingGate(after)?.gate
  return { kind: routeExit ? 'route-exit' : 'timeout', fromPercent: position, toPercent: position,
    ...(gate === undefined ? {} : { gate }) }
}

function narrowFinish(run: DriftRun): LineQualityObservation | undefined {
  if (run.status !== 'finished') return undefined
  const finish = run.ticks - 1 + (run.progress.finishFraction ?? 1)
  if ((run.limitTicks - finish) * RACE_TICK_SECONDS > NARROW_FINISH_SECONDS) return undefined
  const position = driftFurthest(run)
  return { kind: 'narrow-margin', fromPercent: position, toPercent: position, gate: run.course.gates.length - 1 }
}

/** Stop on the first invalid tick. Never put the invalid tick into a retained prefix. */
export function runLineCandidate(prefix: DriftLineTrace, pedals: DriftLinePedals, controls: LineInputSource): DriftLineTrace {
  let run = prefix.run
  const splits = [...prefix.splits]
  const inputs = [...prefix.inputs]
  const checkpoints = [...prefix.checkpoints]
  let miss: { gate: number; observation: LineQualityObservation } | undefined
  while (run.status === 'driving') {
    const input = controls(run)
    const next = step(run, input, pedals)
    assertFinite(next)
    if (!isClean(next)) {
      const failure = invalidTick(run, next)
      const observations = miss?.gate === next.progress.gate ? [miss.observation, failure] : [failure]
      return { run, splits, inputs, checkpoints, observations, stoppedOn: input }
    }
    if (miss?.gate !== next.progress.gate) {
      const observation = missedGate(run, next)
      if (observation) miss = { gate: next.progress.gate, observation }
    }
    inputs.push(input)
    run = next
    driftSplit(splits, run)
    if (run.ticks % CHECKPOINT_INTERVAL === 0) checkpoints.push(run)
  }
  const narrow = narrowFinish(run)
  return { run, splits, inputs, checkpoints, ...(narrow ? { observations: [narrow] } : {}) }
}

/** Rebuild exact solver checkpoints from a compact continuation tape. */
export function restoreDriftLineTrace(initial: DriftRun, pedals: DriftLinePedals,
  { inputs, stoppedOn }: { readonly inputs: readonly DriftLineInput[]; readonly stoppedOn?: DriftLineInput }): DriftLineTrace {
  if (inputs.length > initial.limitTicks) throw new Error('Drift line seed exceeds time limit')
  const splits: DriftSplit[] = []
  const checkpoints = [initial]
  let run = initial
  for (const input of inputs) {
    if (run.status !== 'driving') throw new Error('Drift line seed continued after finish')
    run = step(run, input, pedals)
    assertFinite(run)
    driftSplit(splits, run)
    if (!isClean(run)) throw new Error('Drift line seed left the legal course')
    if (run.ticks % CHECKPOINT_INTERVAL === 0) checkpoints.push(run)
  }
  if (stoppedOn && (run.status !== 'driving' || isClean(step(run, stoppedOn, pedals)))) {
    throw new Error('Drift line seed has an inconsistent terminal input')
  }
  const narrow = narrowFinish(run)
  return { run, splits, inputs, checkpoints, ...(stoppedOn ? { stoppedOn } : {}), ...(narrow ? { observations: [narrow] } : {}) }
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
  return { run, splits: trace.splits.slice(0, run.progress.gate), inputs: trace.inputs.slice(0, tick), checkpoints }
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
