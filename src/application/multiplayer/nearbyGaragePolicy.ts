import type { AppOverlay } from '../appState'
import type { Phase } from './nearbyRaceContracts'
import type { NearbyRace } from './nearbyRace'

export function nearbyGarageDiscipline(room: Pick<ReturnType<NearbyRace['snapshot']>, 'cup' | 'drift'>) {
  if (room.cup) return 'stock'
  return room.drift ? 'drift' : 'race'
}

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

/** Garage is a child of the room. Only leaving both screens ends the connection. */
export function isNearbyRoomOverlay(overlay: AppOverlay): boolean {
  return overlay.type === 'nearby' || (overlay.type === 'garage' && overlay.returnTo === 'nearby')
}
