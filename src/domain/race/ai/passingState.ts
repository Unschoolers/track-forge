import { AI_OVERTAKE } from '@/domain/config'
import type { DifficultyId } from '@/domain/model'
import type { RaceVehicle } from '@/domain/race/raceState'
import type { AiDriverState, AiPersonality } from '@/domain/race/ai/aiState'
import type { TrafficState } from '@/domain/race/ai/traffic'
import { choosePassingLane } from '@/domain/race/ai/lanePlanner'
import { CAR_PASSING_POLICIES, type CarPassingPolicy } from '@/domain/race/ai/aiCarPassingPolicies'

const PASSING_PERSONALITIES = {
  cautious: { distance: 1, speed: 12, preferredLane: 0 },
  opportunist: { distance: 1.4, speed: 4, preferredLane: 1 },
  steady: { distance: 1.25, speed: 4, preferredLane: -1 },
} as const satisfies Record<AiPersonality, { distance: number; speed: number; preferredLane: -1 | 0 | 1 }>
const DEFAULT_PASSING_PERSONALITY = { distance: 1.25, speed: 4, preferredLane: 0 } as const

/** Pure overtake state machine. Vehicle integration remains in the AI driver. */
export function advancePassingState(
  vehicle: RaceVehicle,
  ai: AiDriverState,
  traffic: TrafficState,
  difficulty: DifficultyId,
  { deltaSeconds, policy = CAR_PASSING_POLICIES[vehicle.car] }: {
    deltaSeconds: number; policy?: CarPassingPolicy | undefined
  },
): AiDriverState {
  const tuning = AI_OVERTAKE[difficulty]
  const ahead = traffic.ahead
  const cooldownRemaining = Math.max(0, ai.cooldownRemaining - deltaSeconds)
  if (ai.phase === 'follow') {
    return advanceFollowingState({ vehicle, ai, traffic, difficulty, tuning, policy, ahead, cooldownRemaining })
  }
  const destinationClear = !traffic.nearby.some((entry) =>
    Math.abs(entry.vehicle.lane - ai.baseLane) < Math.max(18, tuning.passClearance) &&
    Math.abs(entry.signedDistance) < Math.max(18, tuning.completionDistance),
  )
  if (ai.phase === 'passing') {
    const holdRemaining = Math.max(0, ai.holdRemaining - deltaSeconds)
    const passElapsed = (ai.passElapsed ?? 0) + deltaSeconds
    const target = traffic.nearby.find((entry) => entry.vehicle.id === ai.passTargetId)
    const targetClear = !target || target.signedDistance < -tuning.completionDistance
    // A stuck pass eventually aborts, but never enters an occupied lane.
    const clear = destinationClear && (targetClear || passElapsed > policy.abandonAfterSeconds)
    const clearTime = clear ? ai.clearTime + deltaSeconds : 0
    if (holdRemaining <= 0 && clearTime >= policy.rejoinClearSeconds) {
      return {
        ...ai,
        phase: 'rejoin',
        targetLane: ai.baseLane,
        holdRemaining: 0,
        clearTime,
      }
    }
    return { ...ai, holdRemaining, clearTime, cooldownRemaining, passElapsed }
  }
  if (!destinationClear) {
    return { ...ai, phase: 'passing', targetLane: ai.passLane, clearTime: 0, cooldownRemaining }
  }
  if (Math.abs(vehicle.lane - ai.baseLane) < 3) {
    return {
      ...ai,
      phase: 'follow',
      targetLane: ai.baseLane,
      passLane: ai.baseLane,
      cooldownRemaining: tuning.laneHold * 2,
      clearTime: 0,
    }
  }
  return { ...ai, targetLane: ai.baseLane, cooldownRemaining }
}

function advanceFollowingState({ vehicle, ai, traffic, difficulty, tuning, policy, ahead, cooldownRemaining }: {
  vehicle: RaceVehicle; ai: AiDriverState; traffic: TrafficState; difficulty: DifficultyId
  tuning: typeof AI_OVERTAKE[DifficultyId]; policy: CarPassingPolicy
  ahead: TrafficState['ahead']; cooldownRemaining: number
}): AiDriverState {
  const personality = ai.personality ? PASSING_PERSONALITIES[ai.personality] : DEFAULT_PASSING_PERSONALITY
  const canInitiate = cooldownRemaining <= 0 && ahead &&
    ahead.distance < tuning.triggerDistance * personality.distance * policy.triggerDistanceScale &&
    ahead.vehicle.speed + personality.speed + policy.passSpeedAdvantage < vehicle.speed
  if (canInitiate && ahead) {
    const passLane = choosePassingLane(vehicle, traffic, difficulty, personality.preferredLane, true)
    if (passLane !== vehicle.lane && passLane !== ai.baseLane) {
      return { ...ai, phase: 'passing', passTargetId: ahead.vehicle.id, passElapsed: 0,
        targetLane: passLane, passLane, holdRemaining: tuning.laneHold, cooldownRemaining, clearTime: 0 }
    }
  }
  return { ...ai, targetLane: ai.baseLane, cooldownRemaining }
}

