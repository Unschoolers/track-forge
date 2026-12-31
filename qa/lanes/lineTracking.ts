import { createRaceLinePilot, type RaceLineState } from '@/application/calibration/raceLinePilot'
import type { CarId } from '@/domain/carId'
import type { Track } from '@/domain/model'
import { applyDriftAutoThrottle } from '@/domain/race/driftAutoThrottle'
import type { DriftBuild } from '@/domain/race/driftBuild'
import { type Layout, normalizeDriftLayout, road } from '@/domain/race/driftLayouts'
import { replayDriftLine, type DriftLineInput, type DriftLinePedals } from '@/domain/race/driftLineEvidence'
import { type DriftRun, startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import type { DriverInput } from '@/domain/race/raceState'
import { lineSteeringCorrection, probeLineSensitivity, type LinePose, type SteeringEdit } from './lineSensitivity'

const EXTRA_FINISH_TICKS = 60
const STRAIGHT: DriverInput = { steering: 0, throttle: 1, braking: false }

interface Simulation<State> {
  readonly initial: State
  step(state: State, input: DriverInput): State | null
  pose(state: State): LinePose
  finished(state: State): boolean
  result(state: State): number | null
}

function baselinePoses<State>(simulation: Simulation<State>, inputs: readonly DriverInput[], expected: number | null): readonly LinePose[] {
  if (expected === null) throw new Error('Line tracking requires an exact clean scoring witness')
  const targets: LinePose[] = []
  let state = simulation.initial
  for (const input of inputs) {
    if (simulation.finished(state)) throw new Error('Line tracking witness has trailing inputs')
    targets.push(simulation.pose(state))
    const next = simulation.step(state, input)
    if (!next) throw new Error('Line tracking witness lost its clean finish')
    state = next
  }
  if (!simulation.finished(state) || simulation.result(state) !== expected) throw new Error('Line tracking witness did not reproduce')
  return targets
}

/** Feedback targets reference the pose *before* executing each requested input,
 * so disturbances do not see a future pose or alter throttle and braking. */
function runTrackingTrial<State>(simulation: Simulation<State>, inputs: readonly DriverInput[], edit: SteeringEdit,
  targets: readonly LinePose[] | null): number | null {
  let state = simulation.initial
  for (let tick = 0; tick < inputs.length + EXTRA_FINISH_TICKS; tick++) {
    const nominal = inputs[tick]
    const target = targets?.[tick]
    const correction = target ? lineSteeringCorrection(target, simulation.pose(state)) : 0
    const request = nominal ? { ...nominal, steering: edit(tick, nominal.steering + correction) } : STRAIGHT
    const next = simulation.step(state, request)
    if (!next) return null
    if (simulation.finished(next)) return simulation.result(next)
    state = next
  }
  return null
}

function compareTracking<State>(simulation: Simulation<State>, inputs: readonly DriverInput[], expected: number | null) {
  const targets = baselinePoses(simulation, inputs, expected)
  return {
    raw: probeLineSensitivity(edit => runTrackingTrial(simulation, inputs, edit, null), inputs.length),
    feedback: probeLineSensitivity(edit => runTrackingTrial(simulation, inputs, edit, targets), inputs.length),
  }
}

/** Real stock solo Race solver; a clean result is elapsed microseconds with all
 * physical gates accepted and no recovery. */
export function compareRaceTracking(track: Track, car: CarId, laps: number, inputs: readonly DriverInput[]) {
  const pilot = createRaceLinePilot(track, car, laps)
  const simulation: Simulation<RaceLineState> = {
    initial: pilot.initial,
    step: (state, input) => pilot.step(state, input, state.pilot),
    pose: state => state.vehicle,
    finished: state => state.timeMicros !== null,
    result: state => state.timeMicros,
  }
  return compareTracking(simulation, inputs, pilot.verify(inputs))
}

function driftSimulation(initial: DriftRun, pedals: DriftLinePedals): Simulation<DriftRun> {
  return {
    initial,
    step(run, input) {
      const next = stepDriftRun(run, pedals === 'auto' ? applyDriftAutoThrottle(run, input) : input)
      return next.progress.inBounds && next.progress.attached && next.status !== 'dnf' ? next : null
    },
    pose: run => run.driver,
    finished: run => run.status === 'finished',
    result: run => run.status === 'finished' && run.score.banked > 0 ? run.score.banked : null,
  }
}

/** Reuses the production Drift rules and the selected automatic pedal curve
 * when applicable. Only clean, positive, on-time points count. */
export function compareDriftTracking(layout: Layout, car: CarId, build: DriftBuild, pedals: DriftLinePedals,
  inputs: readonly DriftLineInput[]) {
  const exact = replayDriftLine(layout, car, build, pedals, inputs)
  if (!exact || Math.ceil(exact.finishTicks) !== inputs.length) throw new Error('Line tracking requires an exact clean scoring witness')
  const course = normalizeDriftLayout(layout)
  const initial = startDriftRun(road(course), car, course.laps, course.seconds, { build })
  const requests = inputs.map(([steering, throttle, braking]) => ({ steering, throttle, braking }))
  return compareTracking(driftSimulation(initial, pedals), requests, exact.points)
}
