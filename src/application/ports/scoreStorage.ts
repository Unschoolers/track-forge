import type { CarId, DifficultyId, TrackId, RouteKind } from '@/domain/model'
import type { PlayerTuning } from '@/domain/race/playerTuning'

export interface ScoreCategory {
  readonly course: string
  readonly laps: number
  readonly mode: 'normal' | 'ghost' | 'time-trial'
  readonly routeKind?: RouteKind
}

export interface ScoreEntry {
  /** Frozen non-stock player build; absent for stock or historical records. */
  readonly playerTuning?: PlayerTuning
  /** Absent for historical scores whose race settings cannot be recovered. */
  readonly category?: ScoreCategory
  readonly time: number
  readonly car: CarId
  readonly difficulty: DifficultyId
  readonly recordedAt: number
}

export interface ScoreStore {
  forTrack(trackId: TrackId): readonly ScoreEntry[]
  /** One display snapshot. Missing IDs have no visible scores. Sync uses its own checked reads. */
  forTracks?(trackIds: readonly TrackId[]): ReadonlyMap<TrackId, readonly ScoreEntry[]>
  record(trackId: TrackId, score: ScoreEntry): boolean
  removeTrack(trackId: TrackId): boolean
}
