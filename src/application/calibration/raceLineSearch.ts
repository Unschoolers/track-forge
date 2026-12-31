import { checkpointRetry, raceTurn, raceLead } from './checkpointRetry'
import { ROAD_GEOMETRY } from '@/domain/config'
import type { CarId, Track } from '@/domain/model'
import { finishGateNumber, pendingTimingGateIndex } from '@/domain/race/arcadeTimingGate'
import { createLineQualityCollector, type LineQualityCollector, type LineQualityObservation, lineQualityPercent } from '@/domain/race/lineQuality'
import type { DriverInput } from '@/domain/race/raceState'
import { MAX_REPLAY_TICKS } from '@/domain/race/replayContract'
import { editedSteering, type LineEdit, type LineStrategy, MAX_LINE_ATTEMPTS, MAX_REFERENCE_ATTEMPTS, type SearchCheckpoint, type SearchObserver, searchDrivingLines } from './lineSearch'
import { type RaceLineSeed, restoreRaceCorrections, saveRaceLineSeed } from './lineSearchCheckpoint'
import { createRaceLinePilot, type RaceLineRecovery, type RaceLineState } from './raceLinePilot'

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

const RADII_PER_WIDTH = 2
const MIN_SHORTCUT_SAVING = ROAD_GEOMETRY.onRoadRadius * RADII_PER_WIDTH
const MIN_SHORTCUT_RATIO = 1.75

function raceFurthest({ race, progress }: RaceLineState): number {
  const lapSamples = race.path.points.length - Number(!race.path.closed)
  return lineQualityPercent(progress, lapSamples * race.totalLaps)
}

function roadDistance({ race }: RaceLineState, index: number): number {
  const { path } = race
  const distance = path.points[index]?.distance ?? 0
  if (!path.closed) return distance
  const start = path.points[race.startPathIndex]?.distance ?? 0
  const offset = race.reversed ? start - distance : distance - start
  return offset >= 0 ? offset : offset + path.totalLength
}

function positionPercent(state: RaceLineState, distance: number): number {
  const { race, vehicle } = state
  return lineQualityPercent(vehicle.lap * race.path.totalLength + distance, race.totalLaps * race.path.totalLength)
}

function observation(kind: LineQualityObservation['kind'], percent: number): LineQualityObservation {
  return { kind, fromPercent: percent, toPercent: percent }
}

function raceGateMiss(state: RaceLineState, gate: number): LineQualityObservation {
  const { race } = state
  const distance = gate === finishGateNumber(race) ? race.path.totalLength : roadDistance(state, pendingTimingGateIndex(race, gate))
  return { ...observation('missed-gate', positionPercent(state, distance)), gate }
}

function isGroundedRoute({ vehicle }: RaceLineState): boolean {
  return vehicle.grounded && !vehicle.gridApproach && vehicle.bridgeFallSeconds === undefined
}

function continuousGroundedLap(before: RaceLineState, after: RaceLineState): boolean {
  return before.vehicle.lap === after.vehicle.lap && isGroundedRoute(before) && isGroundedRoute(after)
}

function hasRoadContact({ vehicle }: RaceLineState): boolean {
  return vehicle.lastRoadContactIndex === vehicle.pathIndex && vehicle.recoveryAnchorIndex === undefined &&
    vehicle.currentSurface !== 'grass'
}

export function shortcutTracker(start: RaceLineState) {
  const { path } = start.race
  // An intentional intersection or alternative arm can legitimately connect distant trunk samples.
  if (path.crossings.length || path.splits?.length) return undefined
  let excursion: { distance: number; travel: number } | undefined
  let best: { saving: number; observation: LineQualityObservation } | undefined
  return {
    observe(before: RaceLineState, after: RaceLineState) {
      if (!continuousGroundedLap(before, after)) {
        excursion = undefined
        return
      }
      if (!excursion && hasRoadContact(before) && after.vehicle.currentSurface === 'grass') {
        excursion = { distance: roadDistance(before, before.vehicle.pathIndex), travel: 0 }
      }
      if (!excursion) return
      excursion.travel += Math.hypot(after.vehicle.x - before.vehicle.x, after.vehicle.y - before.vehicle.y)
      if (!hasRoadContact(after)) return
      const rejoin = roadDistance(after, after.vehicle.pathIndex)
      const routeDistance = rejoin - excursion.distance
      const saving = routeDistance - excursion.travel
      if (saving >= MIN_SHORTCUT_SAVING && routeDistance > MIN_SHORTCUT_RATIO * excursion.travel && saving > (best?.saving ?? 0)) {
        best = { saving, observation: { kind: 'possible-shortcut', fromPercent: positionPercent(after, excursion.distance),
          toPercent: positionPercent(after, rejoin) } }
      }
      excursion = undefined
    },
    best: () => best?.observation,
  }
}

function raceQuality(quality: LineQualityCollector, start: RaceLineState) {
  const observations: LineQualityObservation[] = []
  const shortcut = shortcutTracker(start)
  return {
    observe(before: RaceLineState, after: RaceLineState) {
      shortcut?.observe(before, after)
    },
    recover(before: RaceLineState, recovery: RaceLineRecovery) {
      const position = before.vehicle.gridApproach ? 0 : positionPercent(before, roadDistance(before, recovery.pathIndex))
      observations.push(observation('recovery', position))
      if (recovery.reason === 'missed-checkpoint') {
        observations.push(raceGateMiss(before, before.race.missedCheckpoint?.gate ?? before.vehicle.nextSector))
      }
    },
    record(last: RaceLineState, deadline: number) {
      const finished = last.timeMicros !== null
      const candidate = finished ? shortcut?.best() : undefined
      if (candidate) observations.push(candidate)
      const cutoff = last.race.tick >= Math.min(deadline, MAX_REPLAY_TICKS)
      const outcome = finished ? 'finishes' : cutoff ? 'cutoffs' : 'invalid'
      quality.record(outcome, raceFurthest(last), observations)
    },
  }
}

interface CandidateOptions {
  readonly edit?: LineEdit | undefined
  readonly quality?: LineQualityCollector
  readonly tickLimit?: number
}

interface RaceTraceSuffix {
  readonly start: RaceLineState
  readonly inputs: DriverInput[]
  readonly checkpoints: RaceLineState[]
  readonly corrections: ReadonlyMap<number, LineEdit>
  readonly deadline: number
}

function driveCandidate(pilot: Pilot, work: SearchWork, suffix: RaceTraceSuffix, quality?: LineQualityCollector): Trace {
  const { start, inputs, checkpoints, corrections, deadline } = suffix
  let last = start
  const observer = quality && raceQuality(quality, start)
  const onRecovery = observer && ((recovery: RaceLineRecovery) => observer.recover(last, recovery))
  work.reusedTicks += start.race.tick
  while (last.timeMicros === null && last.race.tick < deadline) {
    const plan = pilot.plan(last)
    const input = changeInput(plan.input, corrections.get(last.race.tick))
    work.simulatedTicks++
    const next = pilot.step(last, input, plan.pilot, onRecovery)
    if (!next) break
    observer?.observe(last, next)
    inputs.push(input)
    last = next
    if (last.race.tick % STRIDE === 0) checkpoints.push(last)
  }
  observer?.record(last, deadline)
  return { last, inputs, checkpoints, corrections }
}

// Restore both chassis and steering memory. The Hard driver plans again on every
// subsequent tick so a different entry speed can change the whole corner exit.
function run(pilot: Pilot, work: SearchWork, base: Trace, { edit, quality, tickLimit }: CandidateOptions): Trace {
  if (edit && redundant(base, edit)) {
    work.duplicateAttempts++
    work.reusedTicks += base.inputs.length
    quality?.record('duplicates', raceFurthest(base.last))
    return base
  }
  const corrections = edit ? revise(base, edit) : base.corrections
  const index = Math.floor((edit?.start ?? 0) / STRIDE)
  const checkpoints = base.checkpoints.slice(0, index + 1)
  const start = checkpoints.at(-1)
  if (!start) throw new Error('Missing Race line checkpoint')
  const inputs = base.inputs.slice(0, start.race.tick)
  // A later finish tick cannot improve the incumbent's fractional time.
  const deadline = tickLimit ?? (base.last.timeMicros === null ? Infinity : base.inputs.length)
  return driveCandidate(pilot, work, { start, inputs, checkpoints, corrections, deadline }, quality)
}

function restoreTrace(pilot: Pilot, initial: Trace, seed: RaceLineSeed): Trace {
  const work: SearchWork = { simulatedTicks: 0, reusedTicks: 0, duplicateAttempts: 0 }
  const trace = run(pilot, work, { ...initial, corrections: restoreRaceCorrections(seed) }, { tickLimit: seed.ticks })
  if (trace.inputs.length !== seed.ticks || trace.last.timeMicros !== seed.timeMicros) throw new Error('Race line seed failed exact restoration')
  return trace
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
  readonly strategy?: LineStrategy | undefined
  readonly continuation?: SearchCheckpoint<RaceLineSeed> | null
  readonly onFirstFinish?: (line: RaceLineWitness) => void
}

export function discoverRaceLine(track: Track, car: CarId, laps: number, budget: number, observer?: RaceSearchObserver) {
  const pilot = createRaceLinePilot(track, car, laps)
  const initial: Trace = { last: pilot.initial, inputs: [], checkpoints: [pilot.initial], corrections: new Map() }
  const work: SearchWork = { simulatedTicks: 0, reusedTicks: 0, duplicateAttempts: 0 }
  const quality = createLineQualityCollector()
  let first = observer?.onFirstFinish
  const continuation = observer?.continuation
  const resume = continuation === undefined ? undefined : {
    checkpoint: continuation,
    save: (trace: Trace) => saveRaceLineSeed(trace.inputs.length, trace.last.timeMicros, trace.corrections),
    restore: (seed: RaceLineSeed) => restoreTrace(pilot, initial, seed),
  }
  function evaluate(base: Trace, edit?: LineEdit) {
    const trace = run(pilot, work, base, { edit, quality })
    if (first && trace.last.timeMicros !== null) {
      const line = witness(pilot, trace)
      if (line) first(line)
      first = undefined
    }
    return trace
  }
  const outcome = searchDrivingLines<Trace, RaceLineSeed>({
    initial, seedCount: 1, allowPowerEdit: true, seed: () => evaluate(initial),
    ticks: trace => trace.inputs.length,
    finished: trace => trace.last.timeMicros !== null, value: trace => trace.last.timeMicros,
    nextTurn: (trace, sector) => raceTurn(trace.inputs, sector),
    retryAfter: observer?.strategy === 'whole' ? MAX_LINE_ATTEMPTS : MAX_REFERENCE_ATTEMPTS,
    retry: (trace, best) => checkpointRetry(trace.last.splits, best.last.splits, trace.inputs.length, raceLead),
    better: faster, frontier,
    vary: evaluate,
  }, budget, observer, resume)
  return {
    work, attempts: outcome.attempts, convergence: outcome.convergence, quality: quality.summary(),
    seedMicros: outcome.checkpoint?.seedValue ?? outcome.seedBest?.last.timeMicros ?? null, best: witness(pilot, outcome.best),
    ...(outcome.checkpoint ? { checkpoint: outcome.checkpoint } : {}),
  }
}
