import type { Track } from '@/domain/model'
import { LEGACY_GHOST_CONDITIONS } from '@/domain/race/ghostRaceConditions'
import type { RaceSetup } from './raceSessionTypes'

/** Only private inbox copies are locked; other ghosts remain flexible. */
export function friendChallengeSetup(track: Track | null | undefined) {
  const ghost = track?.inboxChallengeOrigin && track.creatorChallenge
  if (!ghost) return undefined
  return { car: ghost.car, laps: ghost.laps, mode: 'ghost' as const,
    ...(ghost.conditions ?? LEGACY_GHOST_CONDITIONS) }
}

export function enforceFriendChallengeSetup(track: Track, setup: RaceSetup): RaceSetup {
  const locked = friendChallengeSetup(track)
  if (!locked || setup.mode !== 'ghost') return setup
  return { ...locked, ...(setup.car === locked.car && setup.playerTuning ? { playerTuning: setup.playerTuning } : {}) }
}
