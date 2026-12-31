import { friendChallengeSetup } from '@/application/race/friendChallengeSetup'
import type { AppSnapshot } from '@/application/appState'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { GhostAvailability } from '@/application/race/ghostReplay'

type Overlay = AppSnapshot['overlay']
type ProgressOverlay = Extract<Overlay, { type: 'career' | 'quests' | 'cup-final' | 'results' | 'promotion' | 'forge-pass' }>

export function isProgressOverlay(overlay: Overlay): overlay is ProgressOverlay {
  return overlay.type === 'career' || overlay.type === 'quests' || overlay.type === 'cup-final' ||
    overlay.type === 'results' || overlay.type === 'promotion' || overlay.type === 'forge-pass'
}

type TrackOverlay = Extract<Overlay, { type: 'track-delete' | 'track-share' | 'track-market' | 'track-publication' | 'track-library' | 'track-name' }>

export function isTrackOverlay(overlay: Overlay): overlay is TrackOverlay {
  switch (overlay.type) {
    case 'track-delete':
    case 'track-share':
    case 'track-market':
    case 'track-publication':
    case 'track-library':
    case 'track-name': return true
    default: return false
  }
}

export function returningThroughRaceSetup(state: AppSnapshot, previous: Overlay['type']): boolean {
  return state.mode === 'home' && (
    state.overlay.type === 'race-setup' ||
    ((state.overlay.type === 'options' || state.overlay.type === 'garage') && state.overlay.returnTo === 'race-setup') ||
    (state.overlay.type === 'player-name' && state.overlay.returnTo?.returnTo === 'race-setup') ||
    (state.overlay.type === 'track-library' && previous === 'race-setup')
  )
}

/** Preserve the library's buffered scroll/filter state across related modal journeys. */
export function returnsToTrackLibrary(overlay: Overlay, previous: Overlay['type']): boolean {
  switch (overlay.type) {
    case 'track-share':
    case 'track-publication': return overlay.returnTo.type === 'track-library'
    case 'nearby': return overlay.shareReturnTo?.type === 'track-library'
    case 'track-market': return overlay.returnTo === 'race-library'
    case 'track-delete':
    case 'drift': return true
    case 'garage': return overlay.returnTo === 'drift'
    case 'track-library': return ['track-share', 'track-publication', 'nearby', 'track-market', 'track-delete', 'drift'].includes(previous)
    default: return false
  }
}

/** Older race-session ports expose ghostTime only; preserve the same fallback. */
export function resolveSetupGhost(session: RaceSessionPort, { currentTrack: track, preferences }:
  Pick<AppSnapshot, 'currentTrack' | 'preferences'>): GhostAvailability {
  if (!track) return { kind: 'none' }
  const setup = {
    car: preferences.car,
    difficulty: preferences.difficulty,
    laps: track.routeKind === 'point-to-point' ? 1 : preferences.raceLaps ?? 2,
  }
  const availability = session.ghostAvailability?.(track, setup)
  if (availability) return availability
  const time = session.ghostTime?.(track, setup)
  return time == null ? { kind: 'none' } : { kind: 'exact', time }
}

/** Preview and preparation must use the same fixed configuration as the actual start. */
export function withLockedFriendChallenge(state: AppSnapshot): AppSnapshot {
  const locked = friendChallengeSetup(state.currentTrack)
  if (!locked) return state
  return { ...state, raceLighting: locked.lighting, raceWeather: locked.weather,
    preferences: { ...state.preferences, car: locked.car, difficulty: locked.difficulty, raceLaps: locked.laps, raceMode: locked.mode } }
}
