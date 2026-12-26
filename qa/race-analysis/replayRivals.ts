import { MAX_CONTROL_SAMPLES, type DiagnosticControlSample } from '@/application/race/raceDiagnostics'
import { RaceSession, RIVAL_FINISH_SECONDS, type RaceSetup } from '@/application/race/raceSession'
import { isCarId, isDifficultyId, type Track } from '@/domain/model'
import { createPlayerTuning } from '@/domain/race/playerTuning'
import { isRivalRacing, RACE_TICK_SECONDS, type RaceEvent, stepFinishingRivals, stepRace } from '@/domain/race/raceEngine'
import { isRaceLapCount } from '@/domain/race/raceLaps'
import type { DriverInput, RaceState } from '@/domain/race/raceState'
import { replayRandom } from '@/domain/race/replayContract'
import { validGridPositions } from '@/domain/race/startGrid'
import { decodeTrack } from '@/domain/track/trackCodec'
import { prepareLanePath } from '../lanes/scenarios'

const CONTROL_ROW_LENGTH: DiagnosticControlSample['length'] = 4
// Match the results screen's rival finish window.
const RIVAL_FINISH_TICKS = RIVAL_FINISH_SECONDS / RACE_TICK_SECONDS
const SPECIAL_SETUP_FIELDS = ['cupPractice', 'cupTraining', 'skinTrial', 'shopTrial', 'driftBoostRules']

type Recovery = Extract<RaceEvent, { type: 'vehicle-recovered' }> & { tick: number; time: number }

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isOrdinaryArcadeSetup(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && value.handling === 'arcade' && (value.mode === 'normal' || value.mode === undefined) &&
    SPECIAL_SETUP_FIELDS.every(field => value[field] === undefined)
}

function readSetup(value: unknown): RaceSetup {
  if (!isOrdinaryArcadeSetup(value)) {
    throw new Error('Expected an ordinary single-player Arcade race')
  }
  const { car, difficulty, laps, gridPositions, playerTuning } = value
  if (!isCarId(car) || !isDifficultyId(difficulty) || !isRaceLapCount(laps) ||
    (gridPositions !== undefined && !validGridPositions(gridPositions))) {
    throw new Error('Invalid recorded race setup')
  }
  return {
    car, difficulty, laps, mode: 'normal',
    ...(gridPositions === undefined ? {} : { gridPositions }),
    ...(playerTuning === undefined ? {} : { playerTuning: createPlayerTuning(playerTuning) }),
  }
}

function within(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max
}

function readControl(value: unknown, index: number): DriverInput {
  if (!Array.isArray(value) || value.length !== CONTROL_ROW_LENGTH) throw new Error(`Invalid player control at tick ${index + 1}`)
  const [tick, steering, throttle, braking]: readonly unknown[] = value
  if (tick !== index + 1 || !within(steering, -1, 1) || !within(throttle, 0, 1) || (braking !== 0 && braking !== 1)) {
    throw new Error(`Invalid or missing player control at tick ${index + 1}`)
  }
  return { steering, throttle, braking: braking === 1 }
}

function checkEvents(events: unknown, dropped: unknown, finishTick: number): void {
  if (!Array.isArray(events) || dropped !== 0) throw new Error('Expected a complete race event history')
  let foundFinish = false
  for (const row of events) {
    if (!isRecord(row) || !isRecord(row.event)) throw new Error('Invalid recorded race event')
    if (row.event.type === 'manual-reset') throw new Error('Manual resets are unsupported in rival replay')
    if (row.event.type !== 'race-finished') continue
    if (foundFinish || row.event.reason !== 'finished' || row.tick !== finishTick) {
      throw new Error('Expected one player control per tick through the recorded finish')
    }
    foundFinish = true
  }
  if (!foundFinish) throw new Error('Missing recorded race finish event')
}

function isRecordedTime(value: unknown): value is number | null {
  return value === null || within(value, 0, (MAX_CONTROL_SAMPLES + RIVAL_FINISH_TICKS) * RACE_TICK_SECONDS)
}

function readRecordedTimes(value: unknown): Map<string, number | null> {
  if (!isRecord(value) || value.outcome !== 'finished' || !Array.isArray(value.standings) || value.practiceOnly === true) {
    throw new Error('Expected a completed ordinary race result')
  }
  const times = new Map<string, number | null>()
  for (const standing of value.standings) {
    if (!isRecord(standing) || typeof standing.id !== 'string' || times.has(standing.id) || !isRecordedTime(standing.finishTime)) {
      throw new Error('Invalid recorded standings')
    }
    times.set(standing.id, standing.finishTime)
  }
  if (typeof value.playerTime !== 'number' || value.playerTime !== times.get('player')) {
    throw new Error('Missing recorded player finish time')
  }
  return times
}

function startRace(track: Track, setup: RaceSetup, random: ReturnType<typeof replayRandom>): RaceState {
  const session = new RaceSession({
    random,
    scoreStore: { forTrack: () => [], record: () => true, removeTrack: () => true },
    feedback: { unlock() {}, setEnabled() {}, handle() {}, silenceContinuous() {}, destroy() {} },
  })
  try {
    session.start(track, setup)
    const { state } = session.snapshot()
    if (!state?.vehicles.some(isRivalRacing)) throw new Error('Expected a race with active rivals')
    return { ...state, phase: 'running', countdown: 0 }
  } finally {
    session.destroy()
  }
}

function replayRace(initial: RaceState, controls: readonly DriverInput[], random: ReturnType<typeof replayRandom>) {
  let state = initial
  const recoveries: Recovery[] = []
  for (const control of controls) {
    const step = stepRace(state, control, RACE_TICK_SECONDS, random)
    state = step.state
    for (const event of step.events) {
      if (event.type === 'vehicle-recovered') recoveries.push({ ...event, tick: state.tick, time: state.elapsed })
    }
    if (state.phase === 'finished') break
  }
  if (!state.vehicles.some(vehicle => vehicle.player && vehicle.finishedAt !== null)) {
    throw new Error('Player did not finish with the recorded controls in the current simulation')
  }
  // The production finishing step returns state only, so recovery events end here.
  for (let tick = 0; tick < RIVAL_FINISH_TICKS && state.vehicles.some(isRivalRacing); tick++) {
    state = stepFinishingRivals(state, random)
  }
  return { state, recoveries }
}

function readReplay(exported: unknown) {
  if (!isRecord(exported) || exported.format !== 'trackforge-race-replay' || exported.formatVersion !== 1) {
    throw new Error('Expected a version 1 Track Forge race replay')
  }
  const { playerControls } = exported
  if (exported.tickSeconds !== RACE_TICK_SECONDS || exported.playerInputSampleTicks !== 1 ||
    !Array.isArray(playerControls) || !playerControls.length || playerControls.length > MAX_CONTROL_SAMPLES) {
    throw new Error('Expected a complete, noncompacted 60 Hz player control trace')
  }
  const setup = readSetup(exported.setup)
  const recordedTimes = readRecordedTimes(exported.result)
  checkEvents(exported.events, exported.droppedEvents, playerControls.length)
  const controls = Array.from(playerControls, readControl)
  const track = decodeTrack(exported.track, 1)
  if (!track) throw new Error('Invalid recorded track layout')
  prepareLanePath(track)
  return { setup, track, recordedTimes, controls }
}

export function runReplayRivals(exported: unknown, seed: number) {
  const { setup, track, recordedTimes, controls } = readReplay(exported)
  const random = replayRandom(seed)
  const initial = startRace(track, setup, random)
  if (recordedTimes.size !== initial.vehicles.length || initial.vehicles.some(vehicle => !recordedTimes.has(vehicle.id))) {
    throw new Error('Recorded standings do not match the race grid')
  }
  const { state, recoveries } = replayRace(initial, controls, random)
  return {
    track: track.name,
    seed,
    vehicles: state.vehicles.map(vehicle => ({
      id: vehicle.id, car: vehicle.car, player: vehicle.player,
      finishSeconds: vehicle.finishedAt,
      recordedFinishSeconds: recordedTimes.get(vehicle.id) ?? null,
      recoveries: recoveries.filter(event => event.vehicleId === vehicle.id),
    })),
  }
}
