import type { RandomSource } from '@/domain/race/randomSource'
import { DIFFICULTY_SPECS, ROAD_GEOMETRY } from '@/domain/config'
import { clamp, wrapAngleRadians } from '@/domain/geometry/math'
import type { DifficultyId } from '@/domain/model'
import {
  createAiDriverState,
  type AiDriverState,
} from '@/domain/race/ai/aiState'
import { readCornerTraffic } from '@/domain/race/ai/cornerTraffic'
import { advancePassingState } from '@/domain/race/ai/passingState'
import { compactAiTraffic, aiCourtesyNudge } from '@/domain/race/ai/aiRivalClearance'
import type { TrafficState } from '@/domain/race/ai/traffic'
import type { DriverInput, RaceVehicle } from '@/domain/race/raceState'
import {
  getVehicleStepContext,
  type VehicleStepContext,
  turnAmountAt,
} from '@/domain/race/trackContext'
import { stepVehicle, type SpeedAssist, type PlayerPhysicsOverride } from '@/domain/race/vehiclePhysics'
import { racingPavementAllowance, sweepingPavementAllowance } from '@/domain/race/ai/cornerSpeed'
import { planAiSpeed, type AiSpeedPlanDiagnostics } from '@/domain/race/ai/aiSpeedPlan'
import { planCornerTactics, technicalCornerScale } from '@/domain/race/ai/cornerTactics'
import { plannedApexCut } from '@/domain/race/ai/apexCut'
import { AI_DRIVING_TUNING } from '@/domain/race/ai/aiDrivingTuning'
import { CAR_DRIVING_PROFILES, type CarDrivingProfile } from '@/domain/race/ai/aiCarDrivingProfiles'
import type { CarPassingPolicy } from '@/domain/race/ai/aiCarPassingPolicies'
import type { RoadPath } from '@/domain/track/pathBuilder'

export interface AiDecisionTelemetry extends AiSpeedPlanDiagnostics {
  readonly pathIndex: number
  readonly targetIndex: number
  readonly lookAheadSamples: number
  readonly pursuitSamples: number
  readonly targetDistance: number
  readonly headingErrorRadians: number
  readonly unclampedSteering: number
  readonly desiredSteering: number
  readonly appliedSteering: number
  readonly pursuitLane: number
  readonly bend: number
  readonly cornerBend: number
  readonly cornerPhase: string
  readonly cornerPursuitScale: number
  readonly edgeRisk: number
}

export type AiDecisionObserver = (vehicleId: string, telemetry: AiDecisionTelemetry) => void

const {
  HARD_LOOKAHEAD_SAMPLES,
  SIDESLIP_MIN_SPEED,
  BEND_LOOKAHEAD,
  CENTER_LINE_TURN,
  LANE_CHANGE_LOOKAHEAD,
  LANE_CHANGE_CLEARANCE,
  HARD_PAVEMENT_LOOKAHEAD_SAMPLES,
  SWEEP_LOOKAHEAD_SAMPLES,
  SWEEP_EDGE_MARGIN,
  SWEEP_EDGE_LIMIT,
  SWEEP_HEADING_MARGIN,
  SWEEP_HEADING_LIMIT,
  RACING_PAVEMENT_LOOKAHEAD_SAMPLES,
  RACING_PAVEMENT_SWEEP_SAMPLES,
  RACING_PAVEMENT_EDGE_MARGIN,
  RACING_PAVEMENT_EDGE_LIMIT,
  RACING_PAVEMENT_HEADING_MARGIN,
  RACING_PAVEMENT_HEADING_LIMIT,
  ARCADE_STEERING,
} = AI_DRIVING_TUNING

const NEUTRAL_DRAW = 0.5
const neutralRandom: RandomSource = { next: () => NEUTRAL_DRAW }

function advanceMistake(
  ai: AiDriverState,
  difficulty: DifficultyId,
  deltaSeconds: number,
  random: RandomSource,
): AiDriverState {
  const remaining = Math.max(0, ai.mistakeRemaining - deltaSeconds)
  if (remaining > 0) return { ...ai, mistakeRemaining: remaining }
  const tuning = DIFFICULTY_SPECS[difficulty]
  if (random.next() < tuning.mistakeRate * deltaSeconds) {
    return {
      ...ai,
      mistakeOffset: (random.next() * 2 - 1) * tuning.lineError,
      mistakeRemaining: 0.35 + random.next() * 0.35,
    }
  }
  return { ...ai, mistakeOffset: 0, mistakeRemaining: 0 }
}

interface PursuitFrame {
  readonly vehicle: RaceVehicle
  readonly path: RoadPath
  readonly context: VehicleStepContext
  readonly difficulty: DifficultyId
  readonly reversed: boolean
  readonly direction: number
}

interface PavementPace {
  readonly sweep: number
  readonly racingPace: number
}

function pavementPace({ vehicle, path, context, reversed, direction }: PursuitFrame, arcadePavement: boolean): PavementPace {
  let sweep = arcadePavement ? sweepingPavementAllowance(path, context.nearest.index, reversed) : 0
  let racingPace = arcadePavement ? racingPavementAllowance(path, context.nearest.index, reversed) : 0
  if (sweep > 0 || racingPace > 0) {
    // Back out smoothly if a rival is running wide or is still turning in.
    const roadHeading = Math.atan2(context.tangent.y * direction, context.tangent.x * direction)
    const headingError = Math.abs(wrapAngleRadians(roadHeading - vehicle.angle))
    const edge = 1 - clamp((context.nearest.distance - SWEEP_EDGE_MARGIN) /
      (SWEEP_EDGE_LIMIT - SWEEP_EDGE_MARGIN), 0, 1)
    const alignment = 1 - clamp((headingError - SWEEP_HEADING_MARGIN) /
      (SWEEP_HEADING_LIMIT - SWEEP_HEADING_MARGIN), 0, 1)
    sweep *= edge * alignment
    const racingEdge = 1 - clamp((context.nearest.distance - RACING_PAVEMENT_EDGE_MARGIN) /
      (RACING_PAVEMENT_EDGE_LIMIT - RACING_PAVEMENT_EDGE_MARGIN), 0, 1)
    const racingAlignment = 1 - clamp((headingError - RACING_PAVEMENT_HEADING_MARGIN) /
      (RACING_PAVEMENT_HEADING_LIMIT - RACING_PAVEMENT_HEADING_MARGIN), 0, 1)
    racingPace *= racingEdge * racingAlignment
  }
  return { sweep, racingPace }
}

function pursuitEdgeRisk(vehicle: RaceVehicle, context: VehicleStepContext, difficulty: DifficultyId): number {
  // Hard arcade uses a longer pursuit target and can run wide if its
  // lateral momentum carries it toward the verge. Shorten that target only
  // when needed; never override easier drivers.
  let edgeRisk = 0
  if (difficulty === 'hard') {
    if (!context.onRoad) {
      edgeRisk = 1
    } else {
      const lateralOffset =
        (vehicle.x - context.nearest.point.x) * context.normal.x +
        (vehicle.y - context.nearest.point.y) * context.normal.y
      const lateralVelocity = vehicle.vx * context.normal.x + vehicle.vy * context.normal.y
      const outwardVelocity = Math.max(0, Math.sign(lateralOffset) * lateralVelocity)
      const projectedEdge = Math.abs(lateralOffset) + outwardVelocity * 0.24
      edgeRisk = clamp((projectedEdge - 18) / (ROAD_GEOMETRY.onRoadRadius - 18), 0, 1)
    }
  }
  return edgeRisk
}

function selectPursuitLane(
  { vehicle, path, context, direction, difficulty }: PursuitFrame,
  ai: AiDriverState,
  relaxedAiRivals: boolean,
  traffic: TrafficState,
  relevantTraffic: TrafficState,
) {
  let bend = 0
  for (const sample of BEND_LOOKAHEAD) {
    bend = Math.max(bend, Math.abs(turnAmountAt(path, context.nearest.index + direction * sample, 6)))
  }
  // A wide passing line can point the car across the return arm of a
  // hairpin. Ease toward the center on approach if the space is clear.
  // Hard and Normal make no AI↔AI dodges: their sprites may overlap without
  // physical contact. Easy retains a tiny low-speed courtesy adjustment.
  const lane = ai.targetLane + ai.mistakeOffset + (relaxedAiRivals &&
    difficulty === 'easy' && ai.phase === 'follow'
    ? aiCourtesyNudge(vehicle, traffic, bend, context.onRoad) : 0)
  const centered = lane * (1 - clamp(bend / CENTER_LINE_TURN, 0, 1))
  const inner = Math.min(vehicle.lane, centered) - LANE_CHANGE_CLEARANCE
  const outer = Math.max(vehicle.lane, centered) + LANE_CHANGE_CLEARANCE
  const occupied = relevantTraffic.nearby.some((entry) =>
    Math.abs(entry.signedDistance) < LANE_CHANGE_LOOKAHEAD &&
    entry.vehicle.lane > inner && entry.vehicle.lane < outer)
  const pursuitLane = occupied ? lane : centered
  return { bend, occupied, pursuitLane }
}

interface PursuitAim {
  readonly occupied: boolean
  readonly targetIndex: number
  readonly rawTargetIndex: number
  readonly target: RoadPath['points'][number]
  readonly pursuitLane: number
  readonly corner: ReturnType<typeof planCornerTactics>
}

function pursuitCut(
  { vehicle, path, context, difficulty, reversed }: PursuitFrame, ai: AiDriverState,
  { slipAngle, roadOffset, lateralVelocity }: ReturnType<typeof driverRoadMotion>,
  { occupied, targetIndex }: PursuitAim,
) {
  // Legal shoulder cuts are a *target line*, not modified tire physics.
  // No shortcut during overtakes, uncontrolled slides or missed road contact.
  return !occupied &&
    ai.phase === 'follow' && context.onRoad && vehicle.grounded &&
    context.surface === 'street' &&
    context.nearest.distance < ROAD_GEOMETRY.onRoadRadius * 0.62 &&
    Math.abs(slipAngle) < 0.12
      ? plannedApexCut(
        path,
        targetIndex,
        reversed,
        difficulty,
        { car: vehicle.car, currentRoadOffset: roadOffset, currentLateralVelocity: lateralVelocity, speed: vehicle.speed },
      )
      : { x: 0, y: 0 }
}

function pursuitHeading(
  frame: PursuitFrame, ai: AiDriverState, hardProfile: CarDrivingProfile,
  motion: ReturnType<typeof driverRoadMotion>, pursuit: PursuitAim,
) {
  const { vehicle, path, context, difficulty, direction } = frame
  const { rawTargetIndex, target, pursuitLane, corner } = pursuit
  const cut = pursuitCut(frame, ai, motion, pursuit)
  // This controls an intended racing line, never the actual friction,
  // road support or checkpoint collision geometry.
  const cutScale = difficulty === 'hard' ? hardProfile.hardApexCutScale ?? 1 : 1
  const terminalApproach = !path.closed && rawTargetIndex >= path.points.length - 1
  const terminalBefore = terminalApproach ? path.points[path.points.length - 2] : undefined
  const terminalLength = terminalBefore ? Math.hypot(target.x - terminalBefore.x, target.y - terminalBefore.y) : 0
  // Aim beyond the physical finish plane, rather than braking/turning at its last sample.
  const extension = terminalLength > 0 ? ROAD_GEOMETRY.onRoadRadius : 0
  const aim = terminalBefore && terminalLength > 0
    ? { x: target.x + (target.x - terminalBefore.x) / terminalLength * extension,
        y: target.y + (target.y - terminalBefore.y) / terminalLength * extension }
    : { x: target.x + context.normal.x * pursuitLane + cut.x * cutScale,
        y: target.y + context.normal.y * pursuitLane + cut.y * cutScale }
  const { x: targetX, y: targetY } = aim
  const desiredAngle = (!path.closed && Math.hypot(targetX - vehicle.x, targetY - vehicle.y) < 0.001
    ? Math.atan2(context.tangent.y * direction, context.tangent.x * direction)
    : Math.atan2(targetY - vehicle.y, targetX - vehicle.x)) +
    (context.onRoad ? corner.headingLead : 0)
  return { desiredAngle, targetX, targetY }
}

function pursuitSteering(
  vehicle: RaceVehicle,
  ai: AiDriverState,
  { desiredAngle, slipAngle, corner }: { desiredAngle: number; slipAngle: number; corner: ReturnType<typeof planCornerTactics> },
  tuning: { steerGain: number; reaction: number },
  deltaSeconds: number,
) {
  // Drift-aware countersteering follows the velocity vector without deleting
  // slip: the tire model still determines whether the car keeps sliding.
  const sideslip = vehicle.speed > SIDESLIP_MIN_SPEED
    ? slipAngle * corner.sideslipGain
    : 0
  const unclampedSteering = wrapAngleRadians(desiredAngle - vehicle.angle - sideslip) * tuning.steerGain -
    vehicle.yawRate * 0.38
  const desiredSteer = clamp(unclampedSteering, -1, 1)
  const steer =
    ai.steer +
    (desiredSteer - ai.steer) *
      clamp(tuning.reaction * deltaSeconds, 0, 1)
  return { unclampedSteering, desiredSteer, steer }
}

function planPursuitTarget(
  { vehicle, path, context, difficulty, reversed }: PursuitFrame,
  hardProfile: CarDrivingProfile,
  tuning: { lookAhead: number },
  { arcadePavement, sweep, racingPace }: PavementPace & { readonly arcadePavement: boolean },
  corner: ReturnType<typeof planCornerTactics>,
) {
  // A dynamic chassis needs a speed-scaled pursuit point on the road. When an
  // AI misses the surface, shorten the target so it returns instead of drawing
  // an enormous high-speed arc around a distant point.
  const hardLookAhead = difficulty === 'hard'
    ? hardProfile.hardLookAheadSamples : HARD_LOOKAHEAD_SAMPLES
  const lookAheadSamples = Math.round(
    context.onRoad
      ? clamp(5 + vehicle.speed / 18 + tuning.lookAhead + hardLookAhead, 5, 22)
      : 3,
  )
  const basePace = 1 - racingPace
  const extraSamples = arcadePavement ? Math.round(
    (HARD_PAVEMENT_LOOKAHEAD_SAMPLES + sweep * SWEEP_LOOKAHEAD_SAMPLES) * basePace +
    (RACING_PAVEMENT_LOOKAHEAD_SAMPLES + sweep * RACING_PAVEMENT_SWEEP_SAMPLES) * racingPace,
  ) : 0
  const edgeRisk = pursuitEdgeRisk(vehicle, context, difficulty)
  const pursuitSamples = Math.max(1, Math.round(
    (lookAheadSamples + extraSamples) *
      (1 - 0.5 * edgeRisk * (difficulty === 'hard' ? hardProfile.hardEdgeAvoidanceScale ?? 1 : 1)) *
      corner.pursuitScale * technicalCornerScale(corner.bend, hardProfile.technicalCornerPursuitByDifficulty?.[difficulty] ?? hardProfile.technicalCornerPursuitScale, hardProfile.technicalCornerActivation),
  ))
  const rawTargetIndex = context.nearest.index + (reversed ? -pursuitSamples : pursuitSamples)
  const targetIndex = path.closed
    ? ((rawTargetIndex % path.points.length) + path.points.length) % path.points.length
    : clamp(rawTargetIndex, 0, path.points.length - 1)
  return { lookAheadSamples, basePace, edgeRisk, pursuitSamples, rawTargetIndex, targetIndex }
}

function driverRoadMotion(vehicle: RaceVehicle, context: VehicleStepContext) {
  const slipAngle = vehicle.speed > SIDESLIP_MIN_SPEED
    ? wrapAngleRadians(Math.atan2(vehicle.vy, vehicle.vx) - vehicle.angle) : 0
  const roadOffset = (vehicle.x - context.nearest.point.x) * context.normal.x +
    (vehicle.y - context.nearest.point.y) * context.normal.y
  const lateralVelocity = vehicle.vx * context.normal.x + vehicle.vy * context.normal.y
  return { slipAngle, roadOffset, lateralVelocity }
}

function driverTraffic(traffic: TrafficState, compact: boolean) {
  if (!compact) return { relevantTraffic: traffic, passingTraffic: traffic }
  const relevantTraffic = compactAiTraffic(traffic)
  const passingTraffic = relevantTraffic.ahead?.vehicle.player ? relevantTraffic : { ...relevantTraffic, ahead: null }
  return { relevantTraffic, passingTraffic }
}

interface PursuitDiagnostics {
  readonly targetIndex: number
  readonly lookAheadSamples: number
  readonly pursuitSamples: number
  readonly targetX: number
  readonly targetY: number
  readonly desiredAngle: number
  readonly unclampedSteering: number
  readonly desiredSteer: number
  readonly steer: number
  readonly pursuitLane: number
  readonly bend: number
  readonly corner: ReturnType<typeof planCornerTactics>
  readonly edgeRisk: number
}

function reportAiDecision(
  observer: AiDecisionObserver,
  { vehicle, context }: PursuitFrame,
  speed: AiSpeedPlanDiagnostics,
  { targetIndex, lookAheadSamples, pursuitSamples, targetX, targetY, desiredAngle,
    unclampedSteering, desiredSteer, steer, pursuitLane, bend, corner, edgeRisk }: PursuitDiagnostics,
): void {
  observer(vehicle.id, {
    pathIndex: context.nearest.index,
    targetIndex,
    lookAheadSamples,
    pursuitSamples,
    targetDistance: Math.hypot(targetX - vehicle.x, targetY - vehicle.y),
    headingErrorRadians: wrapAngleRadians(desiredAngle - vehicle.angle),
    unclampedSteering,
    desiredSteering: desiredSteer,
    appliedSteering: steer,
    pursuitLane,
    bend,
    cornerBend: corner.bend,
    cornerPhase: corner.phase,
    cornerPursuitScale: corner.pursuitScale,
    edgeRisk,
    ...speed,
  })
}

interface AiStepOptions {
  readonly deltaSeconds: number
  readonly random?: RandomSource | undefined
  readonly reversed?: boolean | undefined
  readonly speedLimit?: number | undefined
  readonly catchUp?: SpeedAssist | undefined
  readonly hardProfileOverride?: CarDrivingProfile | undefined
  readonly passingPolicyOverride?: CarPassingPolicy | undefined
  /** Test-only comparison switch; all production AI rivals use compact clearance. */
  readonly aiAiTrafficMode?: 'legacy' | 'compact' | undefined
  readonly resolvedContext?: VehicleStepContext | undefined
  readonly observeDecision?: AiDecisionObserver | undefined
  /** Offline player calibration: plan inputs without stepping an AI vehicle. */
  readonly playerPlan?: { readonly physics: PlayerPhysicsOverride; readonly receive: (input: DriverInput, ai: AiDriverState) => void } | undefined
}

function pursuitFrame(
  vehicle: RaceVehicle, path: RoadPath, difficulty: DifficultyId, options: AiStepOptions,
): PursuitFrame {
  const context = options.resolvedContext ?? getVehicleStepContext(path, vehicle)
  const reversed = options.reversed ?? false
  return { vehicle, path, context, difficulty, reversed, direction: reversed ? -1 : 1 }
}

function advanceDriverState(
  { vehicle, difficulty, reversed }: PursuitFrame, traffic: TrafficState,
  corner: ReturnType<typeof planCornerTactics>, options: AiStepOptions,
): AiDriverState {
  const ai = vehicle.ai ?? createAiDriverState(vehicle.lane)
  const passing = advancePassingState(vehicle, ai, traffic, difficulty, {
    deltaSeconds: options.deltaSeconds,
    policy: options.passingPolicyOverride,
    corner: traffic.nearby.length ? readCornerTraffic(corner, reversed) : undefined,
  })
  return advanceMistake(passing, difficulty, options.deltaSeconds, options.random ?? neutralRandom)
}

export function stepAiVehicle(
  vehicle: RaceVehicle,
  path: RoadPath,
  traffic: TrafficState,
  difficulty: DifficultyId,
  options: AiStepOptions,
): RaceVehicle {
  const { deltaSeconds, speedLimit = Number.POSITIVE_INFINITY, catchUp, observeDecision, playerPlan } = options
  if (playerPlan && !vehicle.player) throw new Error('Player plan requires a player vehicle')
  if (path.points.length === 0) return vehicle
  // Hard uses each chassis's cornering technique. Tire forces are shared across difficulties.
  const hardProfile = options.hardProfileOverride ?? CAR_DRIVING_PROFILES[vehicle.car]
  const steering = difficulty === 'hard'
    ? { reaction: hardProfile.hardReaction, steerGain: hardProfile.hardSteerGain }
    : ARCADE_STEERING
  const tuning = { ...DIFFICULTY_SPECS.hard, ...ARCADE_STEERING, ...steering }
  // Every AI uses the same compact rival envelope. Only human-driven
  // vehicles warrant full avoidance and overtaking maneuvers. The legacy
  // switch is restricted to offline comparison runs.
  const relaxedAiRivals = options.aiAiTrafficMode !== 'legacy'
  const { relevantTraffic, passingTraffic } = driverTraffic(traffic, relaxedAiRivals)
  const frame = pursuitFrame(vehicle, path, difficulty, options)
  const { context, reversed, direction } = frame
  const arcadePavement = context.surface === 'street'
  const motion = driverRoadMotion(vehicle, context)
  const { slipAngle, roadOffset, lateralVelocity } = motion
  const corner = planCornerTactics(
    path,
    context.nearest.index,
    reversed,
    { speed: vehicle.speed, slipAngle, roadOffset, roadRadius: ROAD_GEOMETRY.onRoadRadius, lateralVelocity },
  )
  let ai = advanceDriverState(frame, passingTraffic, corner, options)

  const { sweep, racingPace } = pavementPace(frame, arcadePavement)
  const { lookAheadSamples, basePace, edgeRisk, pursuitSamples, rawTargetIndex, targetIndex } = planPursuitTarget(frame, hardProfile, tuning, { arcadePavement, sweep, racingPace }, corner)
  const target = path.points[targetIndex]
  if (!target) return { ...vehicle, ai }
  const { bend, occupied, pursuitLane } = selectPursuitLane(frame, ai, relaxedAiRivals, traffic, relevantTraffic)
  const { desiredAngle, targetX, targetY } = pursuitHeading(frame, ai, hardProfile, motion, { occupied, targetIndex, rawTargetIndex, target, pursuitLane, corner })
  const { unclampedSteering, desiredSteer, steer } = pursuitSteering(vehicle, ai, { desiredAngle, slipAngle, corner }, tuning, deltaSeconds)
  ai = { ...ai, steer }

  const speedPlan = planAiSpeed({
    vehicle, path, relevantTraffic, difficulty, reversed, direction, tuning,
    hardProfile, ai, context, corner, arcadePavement, bend, sweep, basePace,
    racingPace, slipAngle, roadOffset,
    lateralVelocity, edgeRisk, catchUp,
    ...(playerPlan ? { playerPhysics: playerPlan.physics } : {}),
  }, observeDecision !== undefined)
  const { input, speedAssist } = speedPlan
  if (observeDecision && speedPlan.diagnostics) {
    reportAiDecision(observeDecision, frame, speedPlan.diagnostics, {
      targetIndex, lookAheadSamples, pursuitSamples, targetX, targetY, desiredAngle,
      unclampedSteering, desiredSteer, steer, pursuitLane, bend, corner, edgeRisk,
    })
  }
  if (playerPlan) {
    playerPlan.receive({ steering: steer, ...input }, ai)
    return vehicle
  }
  const stepped = stepVehicle(
    vehicle,
    { steering: steer, ...input },
    context,
    deltaSeconds,
    { speedLimit, speedAssist },
  )
  return { ...stepped, ai }
}
