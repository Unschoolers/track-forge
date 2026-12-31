import { clamp, wrapAngleRadians } from '@/domain/geometry/math'
import type { DriftRun } from '@/domain/race/driftRun'
import type { DriverInput } from '@/domain/race/raceState'
import { circuitLines, sprintLines } from '../../tests/fixtures/driftGarageLines'
import { requireFixture } from '../../tests/fixtures/requireFixture'

type Segment = readonly [ticks: number, steering: number, brakeTicks: number, throttle?: 0 | 1]
export interface DriftControls {
  readonly name: string
  begin(): (run: DriftRun) => DriverInput
}

const neutral: DriverInput = { throttle: 0, steering: 0, braking: false }

function expand(segments: readonly Segment[]): DriverInput[] {
  return segments.flatMap(([ticks, steering, brakeTicks, throttle = 1]) => {
    const braking: DriverInput = { steering, throttle, braking: true }
    const driving: DriverInput = { steering, throttle, braking: false }
    return Array.from({ length: ticks }, (_, tick) => tick < brakeTicks ? braking : driving)
  })
}

function fixedTrace([name, segments]: [string, readonly Segment[]]): DriftControls {
  const inputs = expand(segments)
  return { name, begin: () => run => inputs[run.ticks] ?? neutral }
}

function traces(portfolio: Record<string, readonly Segment[]>): DriftControls[] {
  return Object.entries(portfolio).map(fixedTrace)
}

export const sprintTraces = traces(sprintLines)
export const circuitTraces = traces(circuitLines)

export interface CircuitPolicy {
  readonly name: string
  readonly gain: number
  readonly lookAhead: number
  readonly targetSpeed: number
  readonly driftHeading: number
  readonly tapTicks: number
  readonly lateEntry?: { delay: number; speed: number; threshold: number; holdTicks: number; holdLock: number }
}

const PILOT_ENTRY_SPEED = 120
const PILOT_ENTRY_STEERING = 0.36

function segmentAhead(run: DriftRun, samples: number) {
  const { segments, closed } = run.course
  const index = run.progress.cursor + samples
  if (closed || index < segments.length) return requireFixture(segments[index % segments.length])
  // On a sprint the driver aims past the finish, never back at the start.
  const last = requireFixture(segments.at(-1))
  const extra = index - last.index
  return { bend: 0, start: { x: last.start.x + extra * last.delta.x, y: last.start.y + extra * last.delta.y } }
}

function canTap(run: DriftRun, policy: CircuitPolicy, heading: number, bendTicks: number) {
  const { lateEntry } = policy
  if (lateEntry) return bendTicks >= lateEntry.delay && run.driver.speed >= lateEntry.speed &&
    wrapAngleRadians(heading - run.driver.angle) * Math.sign(run.progress.corner) >= lateEntry.threshold
  return Math.abs(policy.gain * wrapAngleRadians(heading - run.driver.angle)) > PILOT_ENTRY_STEERING &&
    run.driver.speed > PILOT_ENTRY_SPEED
}

const MID_APPROACH = 0.5
const LATE_ENTRY_LOCK = 0.7

function policyInput(policy: CircuitPolicy, run: DriftRun, follow: number, sinceTap: number, lastCorner: number): DriverInput {
  const braking = sinceTap < policy.tapTicks
  const holding = sinceTap < policy.tapTicks + (policy.lateEntry?.holdTicks ?? 0)
  const floor = braking ? LATE_ENTRY_LOCK : policy.lateEntry?.holdLock ?? 0
  const direction = Math.sign(lastCorner)
  const steering = holding && policy.lateEntry ? direction * Math.max(floor, follow * direction) : follow
  const powered = holding || run.driver.speed < policy.targetSpeed
  return { steering, braking, throttle: powered ? 1 : 0 }
}

function beginCircuitPolicy(policy: CircuitPolicy) {
  let lastTappedCorner = 0
  let previousCorner = 0
  let bendTicks = 0
  let sinceTap = Infinity
  return (run: DriftRun): DriverInput => {
    const { corner } = run.progress
    const { x, y, angle, driftContact } = run.driver
    bendTicks = corner === previousCorner ? bendTicks + 1 : 0
    previousCorner = corner
    const target = segmentAhead(run, policy.lookAhead).start
    const approach = segmentAhead(run, Math.ceil(policy.lookAhead * MID_APPROACH))
    const driftHeading = driftContact?.sliding ? policy.driftHeading * Math.sign(approach.bend) : 0
    const heading = Math.atan2(target.y - y, target.x - x)
    const aim = heading + driftHeading
    const steering = clamp(policy.gain * wrapAngleRadians(aim - angle), -1, 1)
    if (corner && corner !== lastTappedCorner && canTap(run, policy, policy.lateEntry ? heading : aim, bendTicks)) {
      sinceTap = 0
      lastTappedCorner = corner
    }
    const input = policyInput(policy, run, steering, sinceTap++, lastTappedCorner)
    return driftHeading === 0 ? input : { ...input, throttle: 1 }
  }
}

// Every car and setup gets the same bounded policy portfolio. Feedback changes the actual inputs.
const circuitPolicies: readonly CircuitPolicy[] = [
  { name: 'late-entry-wide', gain: 3.5, lookAhead: 20, targetSpeed: 195, driftHeading: 0.70, tapTicks: 8,
    lateEntry: { delay: 60, speed: 190, threshold: 0, holdTicks: 20, holdLock: 0.95 } },
  { name: 'late-entry-medium', gain: 5, lookAhead: 11, targetSpeed: 165, driftHeading: 0.85, tapTicks: 6,
    lateEntry: { delay: 45, speed: 160, threshold: 0.04, holdTicks: 20, holdLock: 0.48 } },
  { name: 'grip', gain: 3, lookAhead: 17, targetSpeed: 310, driftHeading: 0, tapTicks: 0 },
  { name: 'short-slow', gain: 3, lookAhead: 8, targetSpeed: 195, driftHeading: 0.42, tapTicks: 5 },
  { name: 'short-wide-heading', gain: 3, lookAhead: 8, targetSpeed: 195, driftHeading: 0.58, tapTicks: 5 },
  { name: 'short-fast', gain: 2, lookAhead: 8, targetSpeed: 310, driftHeading: 0.45, tapTicks: 8 },
  { name: 'short-mid-speed', gain: 3, lookAhead: 8, targetSpeed: 235, driftHeading: 0.30, tapTicks: 5 },
  { name: 'medium-look-ahead', gain: 2, lookAhead: 12, targetSpeed: 235, driftHeading: 0.42, tapTicks: 5 },
]

export function adaptiveControls(policy: CircuitPolicy): DriftControls {
  return { name: policy.name, begin: () => beginCircuitPolicy(policy) }
}

export const adaptiveCircuitControls = circuitPolicies.map(adaptiveControls)
const tappingControls = adaptiveCircuitControls.filter(policy => policy.name !== 'grip')

// Longer sight lines cover the open S-bend in either direction, without
// changing the archived circuit drivers or giving any car a bespoke line.
const sprintPolicies: readonly CircuitPolicy[] = [
  { name: 'sprint-medium', gain: 3.5, lookAhead: 14, targetSpeed: 235, driftHeading: 0.4, tapTicks: 6 },
  { name: 'sprint-gentle', gain: 1.5, lookAhead: 18, targetSpeed: 235, driftHeading: 0.4, tapTicks: 6 },
  { name: 'sprint-sharp', gain: 5, lookAhead: 18, targetSpeed: 235, driftHeading: 0.4, tapTicks: 6 },
]

export const adaptiveDriftControls = [...tappingControls, ...sprintPolicies.map(adaptiveControls)]

export const automaticControls = {
  circuit: tappingControls,
  'point-to-point': adaptiveDriftControls,
}
