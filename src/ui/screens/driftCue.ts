import type { DriftTrial } from '@/domain/race/driftTrial'
import type { RaceVehicle, RacePhase } from '@/domain/race/raceState'

function minimumSlip(surface: RaceVehicle['currentSurface']) {
  if (surface === 'ice') return 12
  return surface === 'dirt' ? 16 : 22
}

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
  if (vehicle.braking || vehicle.speed < 90 || vehicle.currentSurface === 'grass') return null
  if (vehicle.slip < minimumSlip(vehicle.currentSurface)) return null
  return vehicle.currentSurface === 'ice' ? 'ICE SLIDE' : 'DRIFT'
}
