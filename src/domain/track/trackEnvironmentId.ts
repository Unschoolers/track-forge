/** Environment identity shared by the game and the standalone API. */
export type TrackEnvironmentId = 'grass' | 'cityscape' | 'desert' | 'kids-room'
export const DEFAULT_TRACK_ENVIRONMENT_ID: TrackEnvironmentId = 'grass'

export function normalizeTrackEnvironmentId(value: unknown): TrackEnvironmentId {
  return value === 'cityscape' || value === 'desert' || value === 'kids-room' ? value : DEFAULT_TRACK_ENVIRONMENT_ID
}
