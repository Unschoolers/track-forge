import type { DriftTrial } from '@/domain/race/driftTrial'
import type { RaceVehicle, RacePhase } from '@/domain/race/raceState'

const MINIMUM_RACE_SPEED = 90
const MINIMUM_RACE_SLIP = { ice: 12, dirt: 16, street: 22 } as const

/** A cue for controlled sideways motion, never for grass spins or parking. */
export function driftCue(
  vehicle: Pick<RaceVehicle, 'speed' | 'slip' | 'braking' | 'currentSurface'> | undefined,
  phase: RacePhase,
  paused: boolean,
  trial?: DriftTrial,
): 'DRIFT' | 'ICE SLIDE' | null {
  if (!vehicle || phase !== 'running' || paused) return null
  // Drift owns qualification and settling. Light braking can still earn points.
  if (trial) return trial.read().score.pendingTicks > 0 ? 'DRIFT' : null
  if (vehicle.braking || vehicle.speed < MINIMUM_RACE_SPEED || vehicle.currentSurface === 'grass') return null
  if (vehicle.slip < MINIMUM_RACE_SLIP[vehicle.currentSurface]) return null
  return vehicle.currentSurface === 'ice' ? 'ICE SLIDE' : 'DRIFT'
}
