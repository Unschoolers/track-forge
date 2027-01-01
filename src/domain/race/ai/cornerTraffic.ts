import { AI_OVERTAKE } from '@/domain/config'
import type { DifficultyId } from '@/domain/model'
import type { RaceVehicle } from '@/domain/race/raceState'
import type { CornerTactics } from './cornerTactics'
import type { TrafficState } from './traffic'

type CornerRead = Pick<CornerTactics, 'phase' | 'turnSign' | 'reversal' | 'drifting' | 'exitTraction'>
const DEFENSE_CLEARANCE_FRACTION = 0.5
const PASSING_PAIR_SIZE = 2
type Side = -1 | 0 | 1

export interface CornerTraffic {
  readonly inside: Side
  readonly holdLine: boolean
}

/** Lanes follow the authored road normal even when the driver travels backwards. */
export function readCornerTraffic(corner: CornerRead, reversed: boolean): CornerTraffic {
  const holdLine = corner.reversal || corner.drifting || corner.exitTraction < 1
  const turn = corner.turnSign * (reversed ? -1 : 1)
  const inside = holdLine || corner.phase !== 'approach' || !turn ? 0 : turn > 0 ? 1 : -1
  return { inside, holdLine }
}

export function preferredPassSide(
  corner: CornerTraffic, ahead: NonNullable<TrafficState['ahead']>, difficulty: DifficultyId, preferred: Side,
): Side | undefined {
  const tuning = AI_OVERTAKE[difficulty]
  // Only defer when both cars still have their passing clearance. Waiting
  // for the emergency braking threshold alone leaves no room to move aside.
  const roomToWait = ahead.distance > PASSING_PAIR_SIZE * tuning.passClearance && ahead.timeToCollision > tuning.emergencyTTC
  if (corner.holdLine && roomToWait) return undefined
  return corner.inside === 0 ? preferred : corner.inside === 1 ? -1 : 1
}

export function defensiveLine(
  vehicle: RaceVehicle, traffic: TrafficState, difficulty: DifficultyId, inside: Side, base: number,
): number {
  if (!inside || traffic.ahead || !vehicle.grounded) return base
  const { completionDistance, triggerDistance, passClearance } = AI_OVERTAKE[difficulty]
  let challenged = false
  for (const { vehicle: other, signedDistance, laneGap } of traffic.nearby) {
    if (!other.player) continue
    if (Math.abs(signedDistance) <= completionDistance) return base
    if (signedDistance < 0 && signedDistance >= -triggerDistance && other.speed > vehicle.speed && laneGap < passClearance) challenged = true
  }
  if (!challenged) return base
  // Defend from the existing lane. Never sweep across the track to block.
  return base + inside * passClearance * DEFENSE_CLEARANCE_FRACTION
}
