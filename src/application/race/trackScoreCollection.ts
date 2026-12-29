import type { ScoreEntry, ScoreStore } from '@/application/ports/storage'
import { normalizeRouteKind, type Track, type TrackId } from '@/domain/model'

/** Prefer one storage snapshot. Built-in content takes precedence on ID collisions. */
export function collectTrackScores(
  libraryTracks: readonly Track[],
  officialTracks: readonly Track[],
  store: Pick<ScoreStore, 'forTrack' | 'forTracks'>,
): Readonly<Record<string, readonly ScoreEntry[]>> {
  const distinct = new Map<TrackId, Track>()
  for (const track of libraryTracks) distinct.set(track.id, track)
  for (const track of officialTracks) distinct.set(track.id, track)

  // Track IDs are external identifiers: '__proto__' must remain a data key.
  const scores = Object.create(null) as Record<string, readonly ScoreEntry[]>
  if (!distinct.size) return scores
  const snapshot = store.forTracks?.([...distinct.keys()])
  for (const track of distinct.values()) {
    const route = normalizeRouteKind(track.routeKind)
    const entries = snapshot ? snapshot.get(track.id) ?? [] : store.forTrack(track.id)
    scores[track.id] = entries.filter(
      score => normalizeRouteKind(score.category?.routeKind) === route,
    )
  }
  return scores
}
