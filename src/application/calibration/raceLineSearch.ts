import type { CarId, Track } from '@/domain/model'
import type { DriverInput } from '@/domain/race/raceState'
import { editedSteering, type LineEdit, type SearchObserver, searchDrivingLines } from './lineSearch'
import { createRaceLinePilot, type RaceLineState } from './raceLinePilot'

type Pilot = ReturnType<typeof createRaceLinePilot>
interface Trace {
  readonly last: RaceLineState
  readonly inputs: readonly DriverInput[]
  readonly checkpoints: readonly RaceLineState[]
  readonly corrections: ReadonlyMap<number, LineEdit>
}

interface SearchWork {
  simulatedTicks: number
  reusedTicks: number
  duplicateAttempts: number
}

const STRIDE = 12

function changeInput(input: DriverInput, edit: LineEdit | undefined): DriverInput {
  if (!edit) return input
  if (edit.channel === 'steering') return { ...input, steering: editedSteering(input.steering, edit) }
  if (edit.channel === 'brake') return { ...input, braking: !input.braking, throttle: input.braking ? 1 : 0 }
  return { ...input, throttle: edit.delta > 0 ? 1 : 0, braking: false }
}

function revise(trace: Trace, edit: LineEdit) {
  const corrections = new Map(trace.corrections)
  if (edit.branch) {
    for (const tick of corrections.keys()) if (tick >= edit.start) corrections.delete(tick)
  }
  for (let tick = edit.start; tick < edit.end; tick++) corrections.set(tick, edit)
  return corrections
}

// With the same controller memory, identical controls imply an identical
// trajectory. Only skip if the edit also preserves every later correction.
function redundant(base: Trace, edit: LineEdit) {
  if (edit.end > base.inputs.length || edit.channel === 'brake') return false
  if (edit.branch) for (const tick of base.corrections.keys()) if (tick >= edit.end) return false
  for (let tick = edit.start; tick < edit.end; tick++) {
    const old = base.inputs[tick]
    if (!old || base.corrections.has(tick)) return false
    const next = changeInput(old, edit)
    if (next.steering !== old.steering || next.braking !== old.braking || next.throttle !== old.throttle) return false
  }
  return true
}

// Restore both chassis and steering memory. The Hard driver plans again on every
// subsequent tick so a different entry speed can change the whole corner exit.
function run(pilot: Pilot, work: SearchWork, base: Trace, edit?: LineEdit): Trace {
  if (edit && redundant(base, edit)) {
    work.duplicateAttempts++
    work.reusedTicks += base.inputs.length
    return base
  }
  const corrections = edit ? revise(base, edit) : base.corrections
  const index = Math.floor((edit?.start ?? 0) / STRIDE)
  const checkpoints = base.checkpoints.slice(0, index + 1)
  const start = checkpoints.at(-1)
  if (!start) throw new Error('Missing Race line checkpoint')
  let last = start
  const inputs = base.inputs.slice(0, start.race.tick)
  work.reusedTicks += start.race.tick
  // A later finish tick cannot improve the incumbent's fractional time.
  const deadline = base.last.timeMicros === null ? Infinity : base.inputs.length
  while (last.timeMicros === null && last.race.tick < deadline) {
    const plan = pilot.plan(last)
    const input = changeInput(plan.input, corrections.get(last.race.tick))
    work.simulatedTicks++
    const next = pilot.step(last, input, plan.pilot)
    if (!next) break
    inputs.push(input)
    last = next
    if (last.race.tick % STRIDE === 0) checkpoints.push(last)
  }
  return { last, inputs, checkpoints, corrections }
}

function faster(left: Trace, right: Trace) {
  return (left.last.timeMicros ?? Infinity) < (right.last.timeMicros ?? Infinity)
}

function frontier(left: Trace, right: Trace): Trace {
  if (left.last.progress !== right.last.progress) return left.last.progress > right.last.progress ? left : right
  if (left.last.timeMicros !== null || right.last.timeMicros !== null) return faster(right, left) ? right : left
  return right.inputs.length < left.inputs.length ? right : left
}

function witness(pilot: Pilot, best: Trace | null) {
  if (!best || best.last.timeMicros === null) return null
  const { inputs, last } = best
  const timeMicros = pilot.verify(inputs)
  if (timeMicros === null || timeMicros !== last.timeMicros) throw new Error('Race line failed exact replay from GO')
  return { timeMicros, inputs }
}

export type RaceLineWitness = NonNullable<ReturnType<typeof witness>>
interface RaceSearchObserver extends SearchObserver {
  readonly onFirstFinish?: (line: RaceLineWitness) => void
}

export function discoverRaceLine(track: Track, car: CarId, laps: number, budget: number, observer?: RaceSearchObserver) {
  const pilot = createRaceLinePilot(track, car, laps)
  const initial: Trace = { last: pilot.initial, inputs: [], checkpoints: [pilot.initial], corrections: new Map() }
  const work: SearchWork = { simulatedTicks: 0, reusedTicks: 0, duplicateAttempts: 0 }
  let first = observer?.onFirstFinish
  function evaluate(base: Trace, edit?: LineEdit) {
    const trace = run(pilot, work, base, edit)
    if (first && trace.last.timeMicros !== null) {
      const line = witness(pilot, trace)
      if (line) first(line)
      first = undefined
    }
    return trace
  }
  const outcome = searchDrivingLines<Trace>({
    initial, seedCount: 1, allowPowerEdit: true, seed: () => evaluate(initial),
    ticks: trace => trace.inputs.length,
    finished: trace => trace.last.timeMicros !== null, value: trace => trace.last.timeMicros,
    better: faster, frontier,
    vary: evaluate,
  }, budget, observer)
  return {
    work, attempts: outcome.attempts, convergence: outcome.convergence,
    seedMicros: outcome.seedBest?.last.timeMicros ?? null, best: witness(pilot, outcome.best),
  }
}
