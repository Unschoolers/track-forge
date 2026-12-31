import { CAR_SPECS, VEHICLE_TERRAIN_SPECS } from '@/domain/config'
import { EDITOR_LIMITS } from '@/domain/editor/editorGeometry'
import { clamp } from '@/domain/geometry/math'
import { isCarId, normalizeRouteKind, type CarId, type Track } from '@/domain/model'
import { hardRivalProfiles } from '@/domain/race/ai/aiCarDrivingProfiles'
import { stepAiVehicle } from '@/domain/race/ai/aiDriver'
import { createAiDriverState, type AiDriverState } from '@/domain/race/ai/aiState'
import { finishGateNumber } from '@/domain/race/arcadeTimingGate'
import { MAX_CUP_ROUND_LAPS } from '@/domain/race/cupRoundSettings'
import { RACE_TICK_SECONDS, stepSoloReplayTick, type RaceEvent, type RaceStepResult } from '@/domain/race/raceEngine'
import { createRace } from '@/domain/race/raceFactory'
import { isRaceLapCount } from '@/domain/race/raceLaps'
import type { DriverInput, RaceState, RaceVehicle } from '@/domain/race/raceState'
import { raceVehicleContext } from '@/domain/race/raceVehicleStepper'
import type { RandomSource } from '@/domain/race/randomSource'
import { raceProgress } from '@/domain/race/ranking'
import { CUP_REPLAY_TRACK_LIMITS, MAX_REPLAY_TICKS, replayRandom } from '@/domain/race/replayContract'
import { rivalRouteGuidance } from '@/domain/race/splitRouteGuidance'
import { roadControlLength, totalRoadPathLength } from '@/domain/track/roadLength'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import { raceSplits, type RaceSplit } from './checkpointRetry'
import { prepareLinePath } from './prepareLinePath'

export interface RaceLineState {
  readonly splits: readonly RaceSplit[]
  readonly race: RaceState
  readonly vehicle: RaceVehicle
  readonly pilot: AiDriverState
  readonly timeMicros: number | null
  /** Monotonic directed sample progress bounded by accepted physical gates. */
  readonly progress: number
}

export type RaceLineRecovery = Extract<RaceEvent, { type: 'vehicle-recovered' }>

interface PilotPlan {
  readonly input: DriverInput
  readonly pilot: AiDriverState
}

const MICROS_PER_SECOND = 1_000_000
const PROOF_SEED = 0
const SOLO_TRAFFIC = { ahead: null, nearby: [] }
const hardProfiles = hardRivalProfiles()

function prepareRacePath(track: Track, car: CarId, laps: number): RoadPath {
  const routeKind = normalizeRouteKind(track.routeKind)
  if (!isCarId(car) || !isRaceLapCount(laps) || laps > MAX_CUP_ROUND_LAPS || (routeKind === 'point-to-point' && laps !== 1)) {
    throw new RangeError('Invalid stock Race line setup')
  }
  // Same upper envelope as the server-authoritative Cup replay compiler.
  if (track.points.length < EDITOR_LIMITS.minimumPoints || roadControlLength(track) > CUP_REPLAY_TRACK_LIMITS.length ||
    track.terrain.cells.length > CUP_REPLAY_TRACK_LIMITS.cells) throw new Error('Track exceeds Cup replay limits')
  const path = prepareLinePath(track)
  if (totalRoadPathLength(path) > CUP_REPLAY_TRACK_LIMITS.length) throw new Error('Track exceeds Cup replay path length')
  return path
}

function initialState(track: Track, path: RoadPath, car: CarId, laps: number): RaceLineState {
  const routeKind = normalizeRouteKind(track.routeKind)
  // Match the verified solo race: stock player, default grid, authored gates,
  // no tuning/boost/assist, normal race difficulty, and the GO clock.
  const created = createRace({
    path, routeKind, playerCar: car, difficulty: 'normal', laps,
    startRatio: track.start?.ratio, reversed: track.start?.reversed,
    recoveryCheckpoints: track.recoveryCheckpoints,
  })
  const vehicle = created.vehicles.find(candidate => candidate.player)
  if (!vehicle) throw new Error('Missing solo Race player')
  const race: RaceState = { ...created, phase: 'running', countdown: 0, vehicles: [vehicle] }
  return { race, vehicle, splits: [], pilot: createAiDriverState(0), timeMicros: null, progress: 0 }
}

function planPlayer({ race, vehicle, pilot }: RaceLineState): PilotPlan {
  const guidance = rivalRouteGuidance(race, { ...vehicle, ai: pilot }, raceVehicleContext(race, vehicle))
  const plans: PilotPlan[] = []
  stepAiVehicle(guidance.vehicle, guidance.path, SOLO_TRAFFIC, 'hard', {
    deltaSeconds: RACE_TICK_SECONDS, reversed: race.reversed,
    hardProfileOverride: hardProfiles[vehicle.car],
    resolvedContext: guidance.context,
    // Planning knows the stock chassis. Neither the AI vehicle step nor its
    // speed assist/proportional service brake is applied to the real chassis.
    playerPlan: {
      physics: { car: CAR_SPECS[vehicle.car], terrain: VEHICLE_TERRAIN_SPECS[vehicle.car] },
      receive: ({ steering, throttle, braking }, nextPilot) => {
        plans.push({ input: { steering: clamp(steering, -1, 1), throttle: clamp(throttle, 0, 1), braking }, pilot: nextPilot })
      },
    },
  })
  const plan = plans[0]
  if (!plan) throw new Error('Race line pilot did not produce player controls')
  return plan
}

function validInput(input: DriverInput): boolean {
  // No optional AI-only controls or activation requests cross this boundary.
  if (typeof input !== 'object' || input === null || Object.keys(input).length !== 3) return false
  return ['steering', 'throttle', 'braking'].every(key => Object.hasOwn(input, key)) &&
    Number.isFinite(input.steering) && Math.abs(input.steering) <= 1 &&
    Number.isFinite(input.throttle) && input.throttle >= 0 && input.throttle <= 1 && typeof input.braking === 'boolean'
}

function legalPlayerTick(next: RaceStepResult, tick: number, player: RaceVehicle): boolean {
  const { state } = next
  return state.tick === tick && [state.elapsed, player.x, player.y, player.z, player.angle,
    player.vx, player.vy, player.speed, player.yawRate].every(Number.isFinite)
}

function finishMicros(next: RaceStepResult, player: RaceVehicle): number | null {
  if (next.state.phase !== 'finished' || player.finishedAt === null || player.lap < next.state.totalLaps ||
    !next.events.some(event => event.type === 'race-finished' && event.reason === 'finished')) return null
  const time = Math.round(player.finishedAt * MICROS_PER_SECOND)
  return Number.isSafeInteger(time) && time > 0 ? time : null
}

function sampleOffset(race: RaceState, index: number): number {
  if (!race.path.closed) return index
  const raw = race.reversed ? race.startPathIndex - index : index - race.startPathIndex
  const count = race.path.points.length
  return ((raw % count) + count) % count
}

function legalProgress(previous: RaceLineState, race: RaceState, player: RaceVehicle): number {
  const count = race.path.points.length
  const length = race.path.closed ? count : count - 1
  if (player.finishedAt !== null) return race.totalLaps * length
  const lap = player.lap * length
  const confirmed = race.timingGates?.[player.nextSector - 2]
  const pending = race.timingGates?.[player.nextSector - 1]
  const lower = confirmed === undefined ? 0 : sampleOffset(race, confirmed)
  const upper = pending === undefined ? length : sampleOffset(race, pending)
  const projected = raceProgress(player, count, race.startPathIndex, race.reversed, race.routeKind) - lap
  // A physical nearest-point jump, backward start crossing or missed gate
  // never credits progress beyond the bounded interval.
  const eligible = !player.gridApproach && player.recoveryAnchorIndex === undefined && projected >= lower && projected <= upper
  return Math.max(previous.progress, lap + (eligible ? projected : lower))
}

function advanceClean(state: RaceLineState, input: DriverInput, pilot: AiDriverState, random: RandomSource,
  onRecovery?: (recovery: RaceLineRecovery) => void): RaceLineState | null {
  if (state.timeMicros !== null || state.race.tick >= MAX_REPLAY_TICKS || !validInput(input)) return null
  const tick = state.race.tick + 1
  const next = stepSoloReplayTick(state.race, { tick, controls: { [state.vehicle.id]: input } }, random)
  const vehicle = next.state.vehicles[0]
  if (!vehicle || !legalPlayerTick(next, tick, vehicle)) return null
  const recovery = next.events.find(event => event.type === 'vehicle-recovered' && event.vehicleId === vehicle.id)
  if (recovery?.type === 'vehicle-recovered') {
    onRecovery?.(recovery)
    return null
  }
  const timeMicros = finishMicros(next, vehicle)
  if (next.state.phase === 'finished' && timeMicros === null) return null
  return { race: next.state, vehicle, pilot, timeMicros, splits: raceSplits(state.splits, next.events, tick, finishGateNumber(next.state), vehicle.speed),
    progress: legalProgress(state, next.state, vehicle) }
}

function verifyInputs(start: () => RaceLineState, inputs: readonly DriverInput[]): number | null {
  if (inputs.length === 0 || inputs.length > MAX_REPLAY_TICKS) return null
  let state = start()
  const random = replayRandom(PROOF_SEED)
  for (const input of inputs) {
    const next = advanceClean(state, input, state.pilot, random)
    if (!next) return null
    state = next
  }
  return state.timeMicros
}

/** The optimizer may cache immutable snapshots to test suffixes. The winning
 * witness is independently run from GO through the same headless solver as
 * the server. Headless direct player ticks do not consume presentation RNG.
 */
export function createRaceLinePilot(track: Track, car: CarId, laps: number) {
  const path = prepareRacePath(track, car, laps)
  const start = () => initialState(track, path, car, laps)
  return {
    initial: start(),
    plan: planPlayer,
    step: (state: RaceLineState, input: DriverInput, pilot: AiDriverState, onRecovery?: (recovery: RaceLineRecovery) => void) =>
      advanceClean(state, input, pilot, replayRandom(PROOF_SEED), onRecovery),
    verify: (inputs: readonly DriverInput[]) => verifyInputs(start, inputs),
  }
}
