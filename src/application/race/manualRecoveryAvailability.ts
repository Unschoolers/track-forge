import type { RaceSessionSnapshot } from './raceSessionTypes'
import { manualRecoveryTicksRemaining } from '@/domain/race/raceState'

/** Input cooldown only: the existing physics hold still releases after 500 ms. */
export const MANUAL_RECOVERY_COOLDOWN_SECONDS = 1

export function canRequestManualRecovery(snapshot: RaceSessionSnapshot): boolean {
  const state = snapshot.state
  if (!state || state.phase !== 'running' || state.paused) return false
  const player = state.vehicles.find(vehicle => vehicle.player)
  return !!player && player.finishedAt === null &&
    state.tick >= (snapshot.recoveryCooldownUntilTick ?? 0) &&
    manualRecoveryTicksRemaining(player, state.tick) === 0
}
