import type { RandomSource } from '@/domain/race/randomSource'
import type { AiDecisionObserver } from '@/domain/race/ai/aiDriver'
import { rivalCatchUp } from '@/domain/race/ai/catchUp'
import { lastRoadRecoveryTarget, nextRoadContactIndex, reachedRecoveryCheckpoint, safeFallbackRecoveryTarget } from '@/domain/race/recoveryCheckpoints'
import { lastSampleBeforeCheckpoint } from '@/domain/race/progress'
import {
  manualRecoveryTicksRemaining,
  type DriverInput,
  type RaceOutcome,
  type RaceState,
  type RaceVehicle,
} from '@/domain/race/raceState'
import {
  buildRaceCameraHints,
  findNearestSafeTrackIndex,
  isVehicleAboveStructures,
  reconcileSupportAfterCollision,
  resetVehicleToTrack,
} from '@/domain/race/trackContext'
import { advanceRaceEffects } from '@/domain/race/effects'
import { ROAD_GEOMETRY, WORLD_ELEVATION } from '@/domain/config'
import { SUPPORT_HEIGHT_EPSILON } from '@/domain/race/vehicleVerticalDynamics'
import { hasVehicleWaterContact } from '@/domain/track/waterExposure'
import { resetRaceVehicle, recoverRacePlayer, recoverRaceVehicle, resetMissedCheckpoint, restoreFrameProgress, RECOVERY_TUNING, advanceRivalOffRoadRecovery } from '@/domain/race/raceRecovery'
import { advanceArcadeTimingGate, finishGateNumber } from '@/domain/race/arcadeTimingGate'
import { hasBridgeFallExpired, trackBridgeFall } from '@/domain/race/bridgeFallRecovery'
import { type VehicleDraft, advanceVehicle, raceVehicleContext, PLAYER_ROUTE_WINDOW } from '@/domain/race/raceVehicleStepper'
import { buildSplitCameraHints } from '@/domain/race/splitRouteGuidance'
import { projectSplitProgress } from '@/domain/race/splitRouteMotion'
import { restoreSplitFrame } from '@/domain/race/splitRouteRecovery'

// Preserve existing engine imports after moving recovery rules to their owner.
export { resetRaceVehicle, recoverRacePlayer } from '@/domain/race/raceRecovery'

export type RaceEvent =
  | { readonly type: 'gate-crossed'; readonly vehicleId: string; readonly gate: number; readonly lap: number; readonly time: number }
  | {
      readonly type: 'surface-changed'
      readonly vehicleId: string
      readonly surface: RaceVehicle['currentSurface']
    }
  | {
      readonly type: 'curb-hit'
      readonly vehicleId: string
      readonly speed: number
    }
  | { readonly type: 'vehicle-jumped'; readonly vehicleId: string; readonly speed: number; readonly x: number; readonly y: number }
  | { readonly type: 'vehicle-landed'; readonly vehicleId: string; readonly strength: number; readonly jump?: true }
  | {
      readonly type: 'vehicle-finished'
      readonly vehicleId: string
      readonly time: number
    }
  | {
      readonly type: 'vehicle-recovered'
      readonly vehicleId: string
      readonly reason: 'off-road' | 'water' | 'missed-checkpoint'
      /** Position and followed road sample before automatic recovery. */
      readonly x: number
      readonly y: number
      readonly pathIndex: number
    }
  | {
      readonly type: 'race-finished'
      readonly reason: RaceOutcome
    }

export const RACE_TICK_SECONDS = 1 / 60

const NEUTRAL_INPUT: DriverInput = { steering: 0, throttle: 0, braking: false }

export interface RaceTickInput {
  /** Running ticks are consecutive and begin at 1. */
  readonly tick: number
  /** Vehicle IDs with direct controls. Omitted rivals use AI and the primary car coasts. */
  readonly controls: Readonly<Record<string, DriverInput | undefined>>
  /** Apply manual recovery for the primary car before advancing this tick. */
  readonly recoverPlayer?: boolean
  /** Explicit manual recovery requests for any controlled vehicle. */
  readonly recoverVehicleIds?: readonly string[]
}

export interface RaceStepResult {
  readonly state: RaceState
  readonly events: readonly RaceEvent[]
  /** In event order, for the accepted player gate crossings on this tick. */
  readonly playerGateFractions?: readonly number[]
}

export type RaceStep = (
  state: RaceState,
  input: DriverInput,
  deltaSeconds: number,
  random: RandomSource,
  observeAiDecision?: AiDecisionObserver,
) => RaceStepResult

interface RoadProgressFrame {
  readonly context: ReturnType<typeof raceVehicleContext>
  readonly previous: RaceVehicle | undefined
  readonly prepared: RaceVehicle
  readonly unrelatedArm: boolean
  readonly recoveryAnchorIndex: number | undefined
  readonly recoveryReacquiredIndex: number | undefined
  readonly usesCheckpoints: boolean
  readonly wasOnRoad: () => boolean
}

function controlsForVehicle(
  controls: RaceTickInput['controls'],
  id: string,
): DriverInput | undefined {
  return Object.hasOwn(controls, id) ? controls[id] : undefined
}

export const stepRace: RaceStep = (state, input, deltaSeconds, random, observeAiDecision) =>
  advanceRace(state, input, deltaSeconds, random, { observeAiDecision })

export function isRivalRacing(vehicle: RaceVehicle): boolean {
  return !vehicle.player && vehicle.finishedAt === null
}

/** Advance only active rivals after the player has finished. */
export function stepFinishingRivals(state: RaceState, random: RandomSource): RaceState {
  const rivals = state.vehicles.filter(isRivalRacing)
  if (rivals.length === 0) return state
  const frame = advanceRace({ ...state, phase: 'running', vehicles: rivals }, NEUTRAL_INPUT, RACE_TICK_SECONDS, random)
  let index = 0
  return {
    ...frame.state,
    phase: 'finished',
    vehicles: state.vehicles.map((vehicle) => isRivalRacing(vehicle) ? frame.state.vehicles[index++] ?? vehicle : vehicle),
  }
}

/** Advances one 60 Hz tick while the race is running and unpaused. */
export function stepRaceTick(
  state: RaceState,
  input: RaceTickInput,
  random: RandomSource,
): RaceStepResult {
  return advanceFixedTick(state, input, random, 'full')
}

/** The verifier has no renderer and no AI consuming the visual RNG stream.
 * Restrict this entry point to a single directly controlled human vehicle.
 * All authoritative physics, progress, recovery and events use the same engine. */
export function stepSoloReplayTick(state: RaceState, input: RaceTickInput, random: RandomSource): RaceStepResult {
  const player = state.vehicles[0]
  if (state.vehicles.length !== 1 || !player?.player || !controlsForVehicle(input.controls, player.id)) {
    throw new Error('Headless replay requires one directly controlled player.')
  }
  return advanceFixedTick(state, input, random, 'headless')
}

type TickPresentation = 'full' | 'headless'

interface TickControls {
  readonly playerInput: DriverInput
  readonly controls: RaceTickInput['controls'] | undefined
}
interface TickClock {
  readonly dt: number
  readonly elapsed: number
}
interface TickProgressContext extends TickControls, TickClock {
  readonly held: ReadonlySet<string>
  readonly events: RaceEvent[]
}
interface TickOutputContext extends TickClock {
  readonly events: RaceEvent[]
  readonly random: RandomSource
  readonly presentation: TickPresentation
}
interface RaceAdvanceOptions {
  readonly controls?: RaceTickInput['controls'] | undefined
  readonly observeAiDecision?: AiDecisionObserver | undefined
  readonly presentation?: TickPresentation
}

function advanceFixedTick(state: RaceState, input: RaceTickInput, random: RandomSource, presentation: TickPresentation): RaceStepResult {
  const expectedTick = state.tick + 1
  if (input.tick !== expectedTick) {
    throw new RangeError(`Expected race tick ${expectedTick}, received ${input.tick}`)
  }
  let beforeStep = input.recoverPlayer ? recoverRacePlayer(state) : state
  if (input.recoverVehicleIds) {
    for (const id of input.recoverVehicleIds) beforeStep = recoverRaceVehicle(beforeStep, id)
  }
  return advanceRace(beforeStep, NEUTRAL_INPUT, RACE_TICK_SECONDS, random, { controls: input.controls, presentation })
}

/** Projects road support and bridge-fall state, then updates gate progress and
 * applies off-road recovery after rolling back any progress made on this tick.
 */
function advanceTickCheckpointProgressAndRoadRecovery(
  state: RaceState,
  moved: readonly RaceVehicle[],
  tick: TickProgressContext,
  onGateCrossing: (vehicleId: string, fraction: number) => void,
): { vehicles: RaceVehicle[]; missedCheckpoint: RaceState['missedCheckpoint'] } {
  const { held, events } = tick
  let missedCheckpoint = state.missedCheckpoint
  const progressed = moved.map((vehicle, index) => {
    if (held.has(vehicle.id) || vehicle.finishedAt !== null) return state.vehicles[index] ?? vehicle
    const frame = prepareRoadProgressFrame(state, vehicle, state.vehicles[index], tick)
    const progressedVehicle = advanceRoadProgress(state, vehicle, frame, tick, onGateCrossing)
    if (vehicle.player) missedCheckpoint = progressedVehicle.missedCheckpoint
    const updated = recoverRoadVehicle(state, progressedVehicle.vehicle, frame, missedCheckpoint, tick)
    const previous = frame.previous
    if (previous && previous.currentSurface !== updated.currentSurface) {
      events.push({
        type: 'surface-changed',
        vehicleId: updated.id,
        surface: updated.currentSurface,
      })
    }
    if (previous && !previous.onCurb && updated.onCurb) {
      events.push({
        type: 'curb-hit',
        vehicleId: updated.id,
        speed: updated.speed,
      })
    }
    return updated
  })
  return { vehicles: progressed, missedCheckpoint }
}

function routeSampleDistance(index: number, reference: number, path: RaceState['path']): number {
  const delta = Math.abs(index - reference)
  return path.closed ? Math.min(delta, path.points.length - delta) : delta
}

function recoveryArmTransition(state: RaceState, vehicle: RaceVehicle, context: ReturnType<typeof raceVehicleContext>) {
  const unrelatedArm = Boolean(vehicle.player &&
    routeSampleDistance(vehicle.pathIndex, context.nearest.index, state.path) > PLAYER_ROUTE_WINDOW)
  const travelledOnNewArm = vehicle.recoveryReacquiredIndex !== undefined && context.onRoad &&
    routeSampleDistance(context.nearest.index, vehicle.recoveryReacquiredIndex, state.path) > PLAYER_ROUTE_WINDOW
  return {
    unrelatedArm,
    progressIndex: unrelatedArm ? vehicle.pathIndex : context.nearest.index,
    recoveryAnchorIndex: travelledOnNewArm ? undefined : vehicle.recoveryAnchorIndex ?? (unrelatedArm ? vehicle.pathIndex : undefined),
    recoveryReacquiredIndex: travelledOnNewArm ? undefined : vehicle.recoveryReacquiredIndex ?? (unrelatedArm ? context.nearest.index : undefined),
  }
}

function nextStuckDuration(vehicle: RaceVehicle, { elapsed, controls, playerInput, dt }: TickControls & TickClock): number {
  const stuckInput = vehicle.player && elapsed > 1.1 && vehicle.speed < 13
    ? (controls && controlsForVehicle(controls, vehicle.id)) ?? playerInput : undefined
  return stuckInput && stuckInput.throttle > 0 && !stuckInput.braking
    ? vehicle.stuckDuration + dt : Math.max(0, vehicle.stuckDuration - dt * 2.5)
}

function projectRoadTransition(
  state: RaceState, vehicle: RaceVehicle, context: ReturnType<typeof raceVehicleContext>,
  splitProgress: ReturnType<typeof projectSplitProgress>,
) {
  if (!splitProgress) return recoveryArmTransition(state, vehicle, context)
  return { progressIndex: splitProgress.pathIndex, unrelatedArm: false,
    recoveryAnchorIndex: undefined, recoveryReacquiredIndex: undefined }
}

function prepareRoadProgressFrame(state: RaceState, vehicle: RaceVehicle, previous: RaceVehicle | undefined, tick: TickControls & TickClock): RoadProgressFrame {
  const context = raceVehicleContext(state, vehicle)
  const splitProgress = vehicle.splitArm && projectSplitProgress(state.path, vehicle, context)
  const { progressIndex, unrelatedArm, recoveryAnchorIndex, recoveryReacquiredIndex } = projectRoadTransition(state, vehicle, context, splitProgress)
  // Held and finished vehicles never enter this step. advanceVehicle owns this
  // tick's fresh draft, so road and recovery updates can share it until publish.
  const prepared: VehicleDraft = vehicle
  prepared.stuckDuration = nextStuckDuration(vehicle, tick)
  prepared.pathIndex = progressIndex
  prepared.pathDistance = state.path.points[progressIndex]?.distance ?? vehicle.pathDistance
  prepared.lane = (vehicle.x - context.nearest.point.x) * context.normal.x + (vehicle.y - context.nearest.point.y) * context.normal.y
  prepared.currentSurface = context.surface
  prepared.onCurb = context.onCurb
  prepared.structureRunId = context.structureRunId
  if (splitProgress) Object.assign(prepared, splitProgress)
  let previousOnRoad: boolean | undefined
  const wasOnRoad = () => previousOnRoad ??= previous ? raceVehicleContext(state, previous).onRoad : false
  return {
    context, previous, prepared,
    unrelatedArm, recoveryAnchorIndex, recoveryReacquiredIndex,
    usesCheckpoints: prepared.player && Boolean(state.recoveryCheckpoints?.length), wasOnRoad,
  }
}

function advanceRoadProgress(
  state: RaceState, vehicle: RaceVehicle, frame: RoadProgressFrame,
  { elapsed, dt }: TickClock, onGateCrossing: (vehicleId: string, fraction: number) => void,
): { vehicle: RaceVehicle; missedCheckpoint: RaceState['missedCheckpoint'] } {
  const { context, previous } = frame
  let updated = previous ? trackBridgeFall(previous, frame.prepared, context, dt) : frame.prepared
  let missedCheckpoint = state.missedCheckpoint
  if (previous && !updated.splitArm) {
    const progress = advanceArcadeTimingGate(
      state,
      previous,
      updated,
      { elapsed, tickSeconds: dt, onRoad: context.onRoad, wasOnRoad: frame.wasOnRoad,
        onCrossing: fraction => onGateCrossing(vehicle.id, fraction) },
    )
    updated = progress.vehicle
    if (vehicle.player) missedCheckpoint = progress.missedCheckpoint
    else if (progress.missedCheckpoint || previous.missedCheckpoint) updated = { ...updated, missedCheckpoint: progress.missedCheckpoint }
  }
  return { vehicle: vehicle.player ? playerRoadProgress(state, updated, frame) : updated, missedCheckpoint }
}

// Timing gates can follow the previous arm through a crossing. Only after they
// have run do we publish the physical road position and recovery checkpoint.
function playerRoadProgress(state: RaceState, vehicle: RaceVehicle, frame: RoadProgressFrame): RaceVehicle {
  if (vehicle.splitArm) return vehicle
  const { context, previous } = frame
  const updated: VehicleDraft = vehicle
  updated.pathIndex = context.nearest.index
  updated.pathDistance = context.nearest.point.distance
  updated.recoveryAnchorIndex = frame.recoveryAnchorIndex
  updated.recoveryReacquiredIndex = frame.recoveryReacquiredIndex
  if (hasRoadContact(updated, frame)) updated.lastRoadContactIndex = nextRoadContactIndex(state, updated)
  if (frame.usesCheckpoints && previous)
    updated.recoveryCheckpoint = reachedRecoveryCheckpoint(state, previous, updated, frame.wasOnRoad() && context.onRoad)
  return updated
}

function hasRoadContact(vehicle: RaceVehicle, frame: RoadProgressFrame): boolean {
  return vehicle.player && vehicle.bridgeFallSeconds === undefined && frame.context.onRoad &&
    vehicle.grounded && !frame.unrelatedArm
}

function recoverRoadVehicle(
  state: RaceState, initial: RaceVehicle, frame: RoadProgressFrame,
  missedCheckpoint: RaceState['missedCheckpoint'], { dt, events }: Pick<TickProgressContext, 'dt' | 'events'>,
): RaceVehicle {
  const { context, previous } = frame
  const playerStuck = initial.player && initial.bridgeFallSeconds === undefined &&
    initial.stuckDuration >= RECOVERY_TUNING.playerStuckSeconds - 1e-9
  const bridgeFallExpired = initial.player && hasBridgeFallExpired(initial.bridgeFallSeconds)
  const rivalBelowDeck = !initial.player && !context.onRoad && context.nearest.distance <= ROAD_GEOMETRY.onRoadRadius
  const recovery = advanceRivalOffRoadRecovery(initial, context, dt)
  const vehicle = recovery.vehicle
  const lostRival = !vehicle.player && vehicle.finishedAt === null && vehicle.grounded &&
    (rivalBelowDeck || recovery.expired)
  if (!playerStuck && !bridgeFallExpired && !lostRival) return vehicle
  const candidate = rollbackRoadRecovery(vehicle, previous, rivalBelowDeck, state)
  const pending = candidate.player ? missedCheckpoint ?? state.missedCheckpoint : candidate.missedCheckpoint
  const reset = rivalBelowDeck && !pending && !state.timingGates?.length
    ? resetVehicleToTrack(candidate, state.path, { pathIndex: candidate.pathIndex, reversed: state.reversed })
    : resetRaceVehicle(candidate, { ...state, missedCheckpoint: pending })
  if (reset === candidate) return vehicle
  events.push({ type: 'vehicle-recovered', vehicleId: vehicle.id, reason: 'off-road', x: vehicle.x, y: vehicle.y, pathIndex: vehicle.pathIndex })
  return reset
}

function rollbackRoadRecovery(vehicle: RaceVehicle, previous: RaceVehicle | undefined, rivalBelowDeck: boolean, state: RaceState): RaceVehicle {
  if (!previous) return vehicle
  const rolledBack = {
    ...vehicle,
    pathIndex: rivalBelowDeck || vehicle.player || state.routeKind === 'point-to-point' ? previous.pathIndex : vehicle.pathIndex,
    ...(vehicle.player ? {} : { missedCheckpoint: vehicle.missedCheckpoint ?? previous.missedCheckpoint }),
  }
  return restoreFrameProgress(state.path.splits?.length ? restoreSplitFrame(rolledBack, previous) : rolledBack, previous)
}

/** Reconciles post-motion support and applies water recovery after gate progress. */
function reconcileTickSupportAndRecoverFromWater(
  state: RaceState,
  progressed: readonly RaceVehicle[],
  held: ReadonlySet<string>,
  missedCheckpoint: RaceState['missedCheckpoint'],
  events: RaceEvent[],
): RaceVehicle[] {
  const vehicles = progressed.map((collided, index) =>
    reconcileVehicleSupport(state, collided, index, missedCheckpoint, { held, events }),
  )
  return vehicles
}

function reconcileVehicleSupport(
  state: RaceState, collided: RaceVehicle, index: number,
  missedCheckpoint: RaceState['missedCheckpoint'], { held, events }: Pick<TickProgressContext, 'held' | 'events'>,
): RaceVehicle {
  const previous = state.vehicles[index]
  if (previous && (held.has(previous.id) || (!previous.player && previous.finishedAt !== null))) return previous
  if (!collided.grounded) return collided
  if (hasDryBaseSupport(state, collided) && !collided.waterRecoveryProtected) return collided
  const context = raceVehicleContext(state, collided)
  const vehicle = reconcileSupportAfterCollision(collided, context)
  const waterContact = hasVehicleWaterContact({
    grounded: vehicle.grounded, terrainMaterial: context.terrainMaterial, safeAboveWater: context.safeAboveWater,
  })
  if (isProtectedBridgePlunge(vehicle)) return vehicle
  if (!waterContact) return clearWaterProtection(vehicle)
  return recoverVehicleInWater(state, vehicle, previous, missedCheckpoint, events)
}

function clearWaterProtection(vehicle: RaceVehicle): RaceVehicle {
  return vehicle.waterRecoveryProtected && vehicle.grounded ? { ...vehicle, waterRecoveryProtected: false } : vehicle
}

function hasDryBaseSupport(state: RaceState, vehicle: RaceVehicle): boolean {
  // Empty terrain is dry and always supports the base plane. Both split arms
  // share that terrain, and raised road structures only add height.
  return state.path.terrainSurface.authoredCellCount === 0 && vehicle.z <= WORLD_ELEVATION.baseHeight + SUPPORT_HEIGHT_EPSILON
}

function recoverVehicleInWater(
  state: RaceState, vehicle: RaceVehicle, previous: RaceVehicle | undefined,
  missedCheckpoint: RaceState['missedCheckpoint'], events: RaceEvent[],
): RaceVehicle {
  if (vehicle.waterRecoveryProtected) return vehicle
  if (previous && (previous.splitArm || vehicle.splitArm)) {
    return recoverSplitWaterContact(state, vehicle, previous, events)
  }
  if (vehicle.player && state.recoveryCheckpoints?.length) {
    const candidate = previous ? restoreFrameProgress({ ...vehicle, pathIndex: previous.pathIndex }, previous) : vehicle
    const reset = resetRaceVehicle(candidate, { ...state, missedCheckpoint })
    if (reset !== candidate) {
      recordWaterRecovery(events, vehicle)
      return reset
    }
  }
  return recoverWaterContact(state, vehicle, previous, missedCheckpoint, events)
}

function recoverSplitWaterContact(state: RaceState, vehicle: RaceVehicle, previous: RaceVehicle, events: RaceEvent[]): RaceVehicle {
  // A legal merge and water contact can occur on the same swept tick. Recover
  // from the arm and gate state at the start of that tick.
  const recovering = restoreFrameProgress(restoreSplitFrame(vehicle, previous), previous)
  const water = resetRaceVehicle(recovering, state)
  recordWaterRecovery(events, vehicle)
  return water
}

function recoverWaterContact(
  state: RaceState,
  vehicle: RaceVehicle,
  previous: RaceVehicle | undefined,
  missedCheckpoint: RaceState['missedCheckpoint'],
  events: RaceEvent[],
): RaceVehicle {
  if (vehicle.player ? missedCheckpoint : vehicle.missedCheckpoint) {
    return recoverMissedCheckpointAtWater(state, vehicle, previous, missedCheckpoint, events)
  }
  return recoverUnprotectedWaterContact(state, vehicle, previous, events)
}

function isProtectedBridgePlunge(vehicle: RaceVehicle): boolean {
  return vehicle.player && vehicle.bridgeFallSeconds !== undefined && !hasBridgeFallExpired(vehicle.bridgeFallSeconds)
}

function recoverMissedCheckpointAtWater(
  state: RaceState, vehicle: RaceVehicle, previous: RaceVehicle | undefined,
  missedCheckpoint: RaceState['missedCheckpoint'], events: RaceEvent[],
): RaceVehicle {
  const pending = vehicle.player ? missedCheckpoint : vehicle.missedCheckpoint
  if (!pending) return vehicle
  const recovering = previous ? restoreFrameProgress(vehicle, previous) : vehicle
  const reset = resetMissedCheckpoint(recovering, { ...state, missedCheckpoint: pending })
  if (reset === recovering) return recovering
  recordWaterRecovery(events, vehicle)
  return reset
}

function recoverUnprotectedWaterContact(
  state: RaceState, vehicle: RaceVehicle, previous: RaceVehicle | undefined, events: RaceEvent[],
): RaceVehicle {
  const recoverySector = previous?.nextSector ?? vehicle.nextSector
  const pathIndex = waterRecoveryTarget(state, vehicle, previous, recoverySector)
  recordWaterRecovery(events, vehicle)
  const recovering = previous
    ? { ...restoreFrameProgress(vehicle, previous), waterRecoveryProtected: pathIndex === undefined }
    : vehicle
  if (pathIndex === undefined && (vehicle.player || state.routeKind === 'point-to-point')) {
    return { ...recovering, vx: 0, vy: 0, speed: 0, yawRate: 0 }
  }
  return resetVehicleToTrack(recovering, state.path, { ...(pathIndex === undefined ? {} : { pathIndex }), reversed: state.reversed })
}

function waterRecoveryTarget(
  state: RaceState, vehicle: RaceVehicle, previous: RaceVehicle | undefined, recoverySector: number,
): number | undefined {
  if (vehicle.player) {
    return lastRoadRecoveryTarget(state, vehicle) ?? safeFallbackRecoveryTarget(state, {
      ...vehicle, pathIndex: previous?.pathIndex ?? vehicle.pathIndex, nextSector: recoverySector,
    })
  }
  if (state.timingGates?.length) return safeFallbackRecoveryTarget(state, { ...vehicle, nextSector: recoverySector })
  const beforeGate = state.routeKind === 'point-to-point'
    ? lastSampleBeforeCheckpoint(state.path, recoverySector, state.timingGates) : undefined
  return findNearestSafeTrackIndex(state.path, vehicle, state.reversed, beforeGate)
}

function recordWaterRecovery(events: RaceEvent[], vehicle: RaceVehicle): void {
  events.push({ type: 'vehicle-recovered', vehicleId: vehicle.id, reason: 'water',
    x: vehicle.x, y: vehicle.y, pathIndex: vehicle.pathIndex })
}

/** Owns one tick's ordered progress/recovery phases: project road support and
 * bridge-fall state; update gates; roll back before off-road recovery; reconcile
 * support and water recovery; then expire missed-gate countdowns.
 */
function advanceRaceTickProgressAndRecovery(
  state: RaceState,
  moved: readonly RaceVehicle[],
  tick: TickProgressContext,
  onGateCrossing: (vehicleId: string, fraction: number) => void,
): { vehicles: RaceVehicle[]; missedCheckpoint: RaceState['missedCheckpoint'] } {
  const { held, dt, events } = tick
  const progress = advanceTickCheckpointProgressAndRoadRecovery(state, moved, tick, onGateCrossing)
  let missedCheckpoint = progress.missedCheckpoint
  let vehicles = reconcileTickSupportAndRecoverFromWater(
    state, progress.vehicles, held, missedCheckpoint, events,
  )
  // Both human and AI countdowns use the same clock and recovery target.
  vehicles = vehicles.map((vehicle, index) => {
    const pending = vehicle.player ? missedCheckpoint : vehicle.missedCheckpoint
    if (!pending) return vehicle
    const alreadyRecovered = events.some(event => event.type === 'vehicle-recovered' && event.vehicleId === vehicle.id)
    const previousPending = vehicle.player ? state.missedCheckpoint : state.vehicles[index]?.missedCheckpoint
    const clear = (result: RaceVehicle): RaceVehicle => {
      if (vehicle.player) { missedCheckpoint = undefined; return result }
      return { ...result, missedCheckpoint: undefined }
    }
    if (alreadyRecovered) return clear(vehicle)
    if (!previousPending || previousPending.gate !== pending.gate) return vehicle
    const remainingSeconds = Math.max(0, pending.remainingSeconds - dt)
    if (remainingSeconds <= 1e-9) {
      const recovered = resetMissedCheckpoint(vehicle, { ...state, missedCheckpoint: pending })
      if (recovered !== vehicle) {
        events.push({ type: 'vehicle-recovered', vehicleId: vehicle.id, reason: 'missed-checkpoint', x: vehicle.x, y: vehicle.y, pathIndex: vehicle.pathIndex })
        return clear(recovered)
      }
    }
    const countdown = { ...pending, remainingSeconds }
    if (vehicle.player) { missedCheckpoint = countdown; return vehicle }
    return { ...vehicle, missedCheckpoint: countdown }
  })
  return { vehicles, missedCheckpoint }
}

const NO_HELD_VEHICLES: ReadonlySet<string> = new Set()
const NO_GATE_FRACTIONS: ReadonlyMap<string, readonly number[]> = new Map()
const NO_CROSSINGS: readonly number[] = []

function heldVehicles(state: RaceState): ReadonlySet<string> {
  let held: Set<string> | undefined
  for (const vehicle of state.vehicles) {
    if (manualRecoveryTicksRemaining(vehicle, state.tick) > 0) {
      held ??= new Set()
      held.add(vehicle.id)
    }
  }
  return held ?? NO_HELD_VEHICLES
}

function advanceRace(
  state: RaceState,
  playerInput: DriverInput,
  deltaSeconds: number,
  random: RandomSource,
  { controls, observeAiDecision, presentation = 'full' }: RaceAdvanceOptions = {},
): RaceStepResult {
  if (state.phase !== 'running' || state.paused || deltaSeconds <= 0) {
    return { state, events: [] }
  }
  const dt = Math.min(0.05, deltaSeconds)
  const elapsed = state.elapsed + dt
  const events: RaceEvent[] = []
  const held = heldVehicles(state)
  const tick: TickProgressContext = { playerInput, controls, held, dt, elapsed, events }
  const moved = moveRaceVehicles(state, tick, random, observeAiDecision)
  const progress = advanceRaceProgress(state, moved, tick)
  const water = reconcilePlayerWater(state, progress.vehicles)
  const vehicles = recordTickVehicleEvents(state, water.vehicles, events, { elapsed, dt, gateFractions: progress.gateFractions })
  return buildRaceStepResult(state, vehicles, { ...progress, waterContact: water.contact }, { events, elapsed, dt, random, presentation })
}

function moveRaceVehicles(
  state: RaceState, { playerInput, dt, controls, held }: TickProgressContext,
  random: RandomSource, observeAiDecision?: AiDecisionObserver,
): RaceVehicle[] {
  return state.vehicles.map((vehicle) => {
    if (vehicle.finishedAt !== null || held.has(vehicle.id)) return vehicle
    const directInput = controls && controlsForVehicle(controls, vehicle.id)
    const input = directInput ?? (vehicle.player ? playerInput : undefined)
    return advanceVehicle(vehicle, state, input, dt, { random, catchUp: input ? undefined : rivalCatchUp(state, vehicle), observeAiDecision })
  })
}

function advanceRaceProgress(
  state: RaceState, moved: readonly RaceVehicle[], tick: TickProgressContext,
): { vehicles: RaceVehicle[]; missedCheckpoint: RaceState['missedCheckpoint']; playerGateFractions: number[] | undefined; gateFractions: ReadonlyMap<string, readonly number[]> } {
  let playerGateFractions: number[] | undefined
  let gateFractions: Map<string, number[]> | undefined
  const progress = advanceRaceTickProgressAndRecovery(state, moved, tick, (vehicleId, fraction) => {
    gateFractions ??= new Map()
    const fractions = gateFractions.get(vehicleId) ?? []
    fractions.push(fraction)
    gateFractions.set(vehicleId, fractions)
    if (state.vehicles.find(vehicle => vehicle.id === vehicleId)?.player) {
      playerGateFractions = fractions
    }
  })
  return { ...progress, playerGateFractions, gateFractions: gateFractions ?? NO_GATE_FRACTIONS }
}

function reconcilePlayerWater(state: RaceState, vehicles: RaceVehicle[]): { vehicles: RaceVehicle[]; contact: boolean } {
  const player = vehicles.find(vehicle => vehicle.player)
  const contact = player ? hasTerminalWaterContact(state, player) : false
  if (!contact) return { vehicles, contact }
  return {
    contact,
    vehicles: vehicles.map(vehicle => vehicle.player && vehicle.finishedAt !== null ? { ...vehicle, finishedAt: null } : vehicle),
  }
}

function hasTerminalWaterContact(state: RaceState, player: RaceVehicle): boolean {
  if (!player.grounded || player.waterRecoveryProtected || isProtectedBridgePlunge(player) ||
    state.path.terrainSurface.authoredCellCount === 0) return false
  const { terrainMaterial, safeAboveWater } = raceVehicleContext(state, player)
  return hasVehicleWaterContact({ grounded: player.grounded, terrainMaterial, safeAboveWater })
}

function recordTickVehicleEvents(
  state: RaceState, vehicles: RaceVehicle[], events: RaceEvent[],
  { elapsed, dt, gateFractions }: { elapsed: number; dt: number; gateFractions: ReadonlyMap<string, readonly number[]> },
): RaceVehicle[] {
  // The tick owns this array, created by the support/recovery projection.
  for (let index = 0; index < vehicles.length; index++) {
    const vehicle = vehicles[index]
    if (!vehicle) continue
    const previous = state.vehicles[index]
    if (!previous) continue
    const recovered = events.some(event => event.type === 'vehicle-recovered' && event.vehicleId === vehicle.id)
    if (restoreVehicleProgressAfterRecovery(vehicles, index, vehicle, previous, recovered)) continue
    if (!recovered) recordJumpAndGateEvents(state, previous, vehicle, events,
      { elapsed, dt, gateFractions: gateFractions.get(vehicle.id) ?? NO_CROSSINGS })
    if (previous.finishedAt === null && vehicle.finishedAt !== null) {
      events.push({ type: 'vehicle-finished', vehicleId: vehicle.id, time: vehicle.finishedAt })
    }
  }
  return vehicles
}

function restoreVehicleProgressAfterRecovery(
  vehicles: RaceVehicle[], index: number, vehicle: RaceVehicle, previous: RaceVehicle, recovered: boolean,
): boolean {
  if (recovered && (vehicle.nextSector !== previous.nextSector || vehicle.lap !== previous.lap)) {
    vehicles[index] = { ...vehicle, nextSector: previous.nextSector, lap: previous.lap, finishedAt: previous.finishedAt }
    return true
  }
  if (recovered && vehicle.jumpFlight) vehicles[index] = { ...vehicle, jumpFlight: false, jumpLaunched: false }
  return false
}

function recordJumpAndGateEvents(
  state: RaceState, previous: RaceVehicle, vehicle: RaceVehicle, events: RaceEvent[],
  { elapsed, dt, gateFractions }: { elapsed: number; dt: number; gateFractions: readonly number[] },
): void {
  if (previous.finishedAt === null && previous.grounded && vehicle.jumpLaunched && !vehicle.grounded) {
    events.push({ type: 'vehicle-jumped', vehicleId: vehicle.id, speed: vehicle.speed, x: previous.x, y: previous.y })
  }
  if (!previous.grounded && vehicle.grounded && (vehicle.landingIntensity > 0.1 || previous.jumpFlight)) {
    events.push({ type: 'vehicle-landed', vehicleId: vehicle.id, strength: vehicle.landingIntensity,
      ...(previous.jumpFlight ? { jump: true as const } : {}) })
  }
  const endGate = vehicle.lap > previous.lap ? finishGateNumber(state) : vehicle.nextSector - 1
  for (let gate = previous.nextSector; gate <= endGate; gate++) {
    const fraction = gateFractions[gate - previous.nextSector] ?? 1
    events.push({ type: 'gate-crossed', vehicleId: vehicle.id, gate, lap: previous.lap, time: elapsed - (1 - fraction) * dt })
  }
}

function buildRaceStepResult(
  state: RaceState, vehicles: RaceVehicle[],
  { missedCheckpoint, waterContact, playerGateFractions }: { missedCheckpoint: RaceState['missedCheckpoint']; waterContact: boolean; playerGateFractions: readonly number[] | undefined },
  output: TickOutputContext,
): RaceStepResult {
  const { events } = output
  const player = vehicles.find(vehicle => vehicle.player)
  const terminalReason = waterContact ? 'water' : player?.finishedAt !== null && player?.finishedAt !== undefined ? 'finished' : null
  if (terminalReason) events.push({ type: 'race-finished', reason: terminalReason })
  const stateAfterTick = createAdvancedRaceState(state, vehicles, { missedCheckpoint, terminalReason, player }, output)
  const playerGateCrossed = events.some(event => event.type === 'gate-crossed' && event.vehicleId === player?.id)
  return { state: stateAfterTick, events, ...(playerGateFractions && playerGateCrossed ? { playerGateFractions } : {}) }
}

function createAdvancedRaceState(
  state: RaceState, vehicles: RaceVehicle[],
  { missedCheckpoint, terminalReason, player }: { missedCheckpoint: RaceState['missedCheckpoint']; terminalReason: 'water' | 'finished' | null; player: RaceVehicle | undefined },
  { events, elapsed, dt, random, presentation }: TickOutputContext,
): RaceState {
  const impactShake = Math.min(6, Math.max(0, (player?.landingIntensity ?? 0) * 4.5))
  return {
    ...state, vehicles, missedCheckpoint: terminalReason ? undefined : missedCheckpoint,
    tick: state.tick + 1, elapsed, phase: terminalReason ? 'finished' : 'running',
    ...(presentation === 'full' ? {
      cameraHints: updateRaceCameraHints(state, player, events, impactShake, dt),
      effects: advanceRaceEffects(
        state.effects,
        vehicles,
        events,
        dt,
        { random, tick: state.tick, isRaised: vehicle => isVehicleAboveStructures(vehicle, state.path) },
      ),
    } : {}),
  }
}

function updateRaceCameraHints(state: RaceState, player: RaceVehicle | undefined, events: RaceEvent[], shake: number, dt: number): RaceState['cameraHints'] {
  if (!player) return state.cameraHints
  const recovered = events.some(event => event.type === 'vehicle-recovered' && event.vehicleId === player.id)
  const camera = player.splitArm ? buildSplitCameraHints : buildRaceCameraHints
  return { ...camera(state.path, player, state.reversed, recovered ? undefined : state.cameraHints, dt), shake }
}
