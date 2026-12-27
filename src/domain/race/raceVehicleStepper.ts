import { cachedRaceRoadContact } from '@/domain/race/raceRoadContactCache'
import type { RandomSource } from '@/domain/race/randomSource'
import { stepAiVehicle, type AiDecisionObserver } from '@/domain/race/ai/aiDriver'
import { getTrafficState } from '@/domain/race/ai/traffic'
import { manualRecoveryTicksRemaining, type DriverInput, type RaceState, type RaceVehicle } from '@/domain/race/raceState'
import { gradeForTravel, getVehicleStepContext, hasContinuousRoadSupport, type VehicleStepContext } from '@/domain/race/trackContext'
import { stepVehicle, type SpeedAssist } from '@/domain/race/vehiclePhysics'
import { stepVehicleVerticalDynamics } from '@/domain/race/vehicleVerticalDynamics'
import { findJumpTakeoff } from '@/domain/race/jumpTakeoff'
import { advanceDriftBoost } from '@/domain/race/driftBoost'
import { activeSplitContact, transitionSplitArm } from '@/domain/race/splitRouteMotion'
import { alternativeForkSupport, splitRoadContact } from '@/domain/race/splitRouteContact'
import { planRivalSplit, rivalRouteGuidance } from '@/domain/race/splitRouteGuidance'

export const PLAYER_ROUTE_WINDOW = 12

export function raceVehicleContext(race: RaceState, vehicle: RaceVehicle, previous?: VehicleStepContext) {
  // A car moves only a few samples per step. Keep the player on its current
  // road when a nearby return arm is closer; physical road reacquisition
  // beyond this window does not by itself advance timing gates.
  const radius = race.routeKind === 'point-to-point' || vehicle.player ? PLAYER_ROUTE_WINDOW : undefined
  const active = activeSplitContact(race.path, vehicle)
  if (active) return splitRoadContact(active, vehicle, active.cursor.sampleIndex)
  const localOnly = Boolean(race.path.splits?.length)
  const context = hasContinuousRoadSupport(previous)
    ? getVehicleStepContext(race.path, vehicle, previous, radius, localOnly)
    : cachedRaceRoadContact(race, vehicle, radius, localOnly)
  return localOnly ? alternativeForkSupport(race, vehicle, context) : context
}

function boostSpeedCeiling(rules: NonNullable<RaceState['driftBoostRules']>, snapshot: ReturnType<typeof advanceDriftBoost>['snapshot']): number {
  switch (snapshot.phase) {
    case 'active': return rules.speedCeilingMultiplier
    case 'returning': return 1 + (rules.speedCeilingMultiplier - 1) *
      snapshot.remainingTicks / Math.max(1, Math.ceil(rules.returnSeconds * 60))
    default: return 1
  }
}

function moveControlledVehicle(vehicle: RaceVehicle, race: RaceState, input: DriverInput, deltaSeconds: number, previousContext: VehicleStepContext): RaceVehicle {
  const rules = race.driftBoostRules
  const boost = rules
    ? advanceDriftBoost(vehicle.driftBoost, rules, {
        angle: vehicle.angle,
        vx: vehicle.vx,
        vy: vehicle.vy,
        onRoad: previousContext.onRoad,
        grounded: vehicle.grounded,
        collision: false,
        recovering: manualRecoveryTicksRemaining(vehicle, race.tick) > 0,
        braking: input.braking,
      }, deltaSeconds, input.boostRequested)
    : undefined
  let moved = stepVehicle(
    vehicle,
    input,
    previousContext,
    deltaSeconds,
    { boost: boost && rules
      ? {
          rules,
          activated: boost.activated,
          active: boost.snapshot.phase === 'active',
          speedCeilingMultiplier: boostSpeedCeiling(rules, boost.snapshot),
        }
      : undefined, playerPhysics: vehicle.player ? race.playerPhysics : undefined },
  )
  if (boost) moved = { ...moved, driftBoost: boost.snapshot }
  return moved
}

export function advanceVehicle(
  vehicle: RaceVehicle,
  race: RaceState,
  input: DriverInput | undefined,
  deltaSeconds: number,
  { random, catchUp, observeAiDecision }: {
    random: RandomSource; catchUp?: SpeedAssist | undefined; observeAiDecision?: AiDecisionObserver | undefined
  },
): RaceVehicle {
  const previousContext = raceVehicleContext(race, vehicle)
  let moved: RaceVehicle
  if (input) {
    moved = moveControlledVehicle(vehicle, race, input, deltaSeconds, previousContext)
  } else {
    const rival = planRivalSplit(race, vehicle, random)
    const guidance = rivalRouteGuidance(race, rival, previousContext)
    moved = stepAiVehicle(
      guidance.vehicle,
      guidance.path,
      getTrafficState(guidance.vehicle, guidance.others, guidance.path, race.reversed),
      race.difficulty,
      { deltaSeconds, random, reversed: race.reversed, speedLimit: race.aiVehicleSpeedLimits?.[vehicle.id] ?? Number.POSITIVE_INFINITY, catchUp, hardProfileOverride: race.aiProfileOverrides?.[vehicle.car], passingPolicyOverride: race.aiPassingPolicyOverrides?.[vehicle.car], aiAiTrafficMode: race.aiAiTrafficMode, resolvedContext: guidance.context, observeDecision: observeAiDecision },
    )
    if (guidance.vehicle !== rival) moved = { ...moved, pathIndex: rival.pathIndex }
  }
  const transitioned = transitionSplitArm(race, vehicle, moved, previousContext.onRoad)
  return resolveVerticalMotion(vehicle, transitioned, race, previousContext, deltaSeconds)
}

function preparedJumpTakeoff(race: RaceState, vehicle: RaceVehicle, moved: RaceVehicle, context: VehicleStepContext) {
  if (!context.onRoad || vehicle.splitArm || moved.splitArm) return undefined
  return findJumpTakeoff(race.path, vehicle, moved, context.structureRunId)
}

function resolveVerticalMotion(
  vehicle: RaceVehicle, moved: RaceVehicle, race: RaceState,
  previousContext: VehicleStepContext, deltaSeconds: number,
): RaceVehicle {
  const nextContext = raceVehicleContext(race, moved, previousContext)
  const longitudinalSpeed = Math.abs(
    moved.vx * nextContext.tangent.x +
      moved.vy * nextContext.tangent.y,
  )
  // The swept crossing owns takeoff, even if the endpoint has left the road.
  const jumpTakeoff = preparedJumpTakeoff(race, vehicle, moved, previousContext)
  const vertical = stepVehicleVerticalDynamics(
    vehicle,
    {
      previousSurfaceHeight: previousContext.surfaceHeight,
      surfaceHeight: nextContext.surfaceHeight,
      grade: gradeForTravel(nextContext.grade, race.reversed),
      longitudinalSpeed: jumpTakeoff?.longitudinalSpeed ?? longitudinalSpeed,
      previousOverRoad: previousContext.onRoad,
      overRoad: nextContext.onRoad,
      ...(previousContext.structureRunId?.startsWith('jump:') &&
        previousContext.structureRunId !== nextContext.structureRunId ? { leftJumpSupport: true } : {}),
      ...(jumpTakeoff ? { jumpTakeoff } : {}),
    },
    deltaSeconds,
  )
  const jumpLaunched = !!jumpTakeoff && !vertical.grounded && vertical.verticalVelocity > 0
  return { ...moved, ...vertical, jumpLaunched, jumpFlight: !vertical.grounded && (jumpLaunched || vehicle.jumpFlight === true) }
}

