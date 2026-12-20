import type { Phase } from './nearbyRaceContracts'

interface NearbyGarageState {
  readonly phase: Phase
  readonly localReady: boolean
  readonly readyPending: boolean
  readonly unlockPending: boolean
}

/** A player must finish cancelling readiness before changing Garage settings. */
export function nearbyGarageAvailable(state: NearbyGarageState): boolean {
  return state.phase === 'idle' ||
    (state.phase === 'lobby' && !state.localReady && !state.readyPending && !state.unlockPending)
}
