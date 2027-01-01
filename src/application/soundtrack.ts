import type { AppSnapshot } from '@/application/appState'
import { cupTrackIds } from '@/application/race/circuitCup'
import type { Track } from '@/domain/model'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { normalizeTrackEnvironmentId, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'

type SoundtrackState = Pick<AppSnapshot, 'mode' | 'paused' | 'overlay' | 'cup' | 'tracks'>

/** Select the soundtrack and its mix independently of the browser audio player. */
export function selectSoundtrack(snapshot: SoundtrackState, raceTrack: Track | null): {
  readonly track: 'menu' | 'editor' | TrackEnvironmentId | null
  readonly gain: number
} {
  const cupFinal = snapshot.overlay.type === 'cup-final'
  const cupTrackId = cupFinal && snapshot.cup ? cupTrackIds(snapshot.cup)[snapshot.cup.index] : undefined
  const track = cupTrackId
    ? snapshot.tracks.find(({ id }) => id === cupTrackId) ??
      OFFICIAL_COURSES.find(({ track: course }) => course.id === cupTrackId)?.track
    : raceTrack
  return {
    track: snapshot.mode === 'race' || cupFinal
      ? normalizeTrackEnvironmentId(track?.environmentId)
      : snapshot.mode === 'editor' ? 'editor' : 'menu',
    gain: snapshot.paused || cupFinal ? .65 : 1,
  }
}
