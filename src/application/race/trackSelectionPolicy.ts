import type { AppOverlay, RaceSetupOverlay, RaceSetupReturn, TrackLibraryPurpose } from '@/application/appState'

export type TrackSelectionDecision =
  | { readonly type: 'invalid' }
  | { readonly type: 'cup'; readonly lineupFull: boolean }
  | { readonly type: 'nearby-rematch' }
  | { readonly type: 'nearby-host'; readonly available: boolean }
  | { readonly type: 'solo' }

export function decideTrackSelection(input: {
  readonly ready: boolean
  readonly trackLibraryPurpose: TrackLibraryPurpose | undefined
  readonly cupLineupLength: number
  readonly nearbyHostAvailable: boolean
}): TrackSelectionDecision {
  if (!input.ready) return { type: 'invalid' }

  switch (input.trackLibraryPurpose) {
    case 'cup':
      return { type: 'cup', lineupFull: input.cupLineupLength >= 12 }
    case 'nearby':
      return { type: 'nearby-rematch' }
    case 'nearby-host':
      return { type: 'nearby-host', available: input.nearbyHostAvailable }
    default:
      return { type: 'solo' }
  }
}

/** Solo setup retains only non-default entry points, without a generic modal stack. */
export function raceSetupFromSelection(origin: AppOverlay): RaceSetupOverlay {
  if (origin.type === 'track-market' || origin.type === 'inbox' || origin.type === 'career') return { type: 'race-setup', returnTo: origin }
  if (origin.type === 'track-library' && origin.purpose === 'edit') {
    return { type: 'race-setup', returnTo: { type: 'track-library', purpose: 'edit' } }
  }
  return { type: 'race-setup' }
}

export function retainRaceSetupReturn(origin: AppOverlay, destination: string): { readonly raceSetupReturn?: RaceSetupReturn } {
  if (destination !== 'race-setup' || origin.type !== 'race-setup' || !origin.returnTo) return {}
  return { raceSetupReturn: origin.returnTo }
}

export function restoreRaceSetup(context: { readonly raceSetupReturn?: RaceSetupReturn }): RaceSetupOverlay {
  return { type: 'race-setup', ...(context.raceSetupReturn ? { returnTo: context.raceSetupReturn } : {}) }
}
