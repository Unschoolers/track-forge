import type { RoadSplit, Track } from '../model.js'
import { encodeTrackZones, type EncodedTrack } from './sceneryZonesCodec.js'

const ROAD_LAYOUT_VERSION = 1
const DRIFT_ROAD_LAYOUT_VERSION = 2

type StoredRoadCourse = Omit<EncodedTrack, 'points' | 'splits'> & {
  readonly roadLayout: {
    readonly version: typeof ROAD_LAYOUT_VERSION
    readonly points: Track['points']
    readonly splits: readonly RoadSplit[]
  } | {
    readonly version: typeof DRIFT_ROAD_LAYOUT_VERSION
    readonly points: Track['points']
  }
}

/** Older readers require top-level points or a recognized road layout version. */
export function encodeStoredCourse(track: Track): EncodedTrack | StoredRoadCourse {
  const encoded = encodeTrackZones(track)
  const { points, splits, ...metadata } = encoded
  if (track.drift) return { ...metadata, roadLayout: { version: DRIFT_ROAD_LAYOUT_VERSION, points } }
  return splits?.length ? { ...metadata, roadLayout: { version: ROAD_LAYOUT_VERSION, points, splits } } : encoded
}

export function unpackStoredCourse(value: unknown): unknown {
  if (!value || typeof value !== 'object' || !('roadLayout' in value)) return value
  const { roadLayout, ...metadata } = value
  if ('points' in metadata || 'splits' in metadata) return undefined
  if ('drift' in metadata) return validStoredDriftLayout(roadLayout) ? { ...metadata, points: roadLayout.points } : undefined
  if (!validStoredLayout(roadLayout)) return undefined
  return { ...metadata, points: roadLayout.points, splits: roadLayout.splits }
}

export function isStoredDriftCourse(value: unknown, id: string): boolean {
  return Boolean(value && typeof value === 'object' && 'id' in value && value.id === id &&
    'drift' in value && value.drift !== undefined && !('points' in value) && !('splits' in value) &&
    'roadLayout' in value && validStoredDriftLayout(value.roadLayout))
}

export function hasStoredDriftRoad(value: unknown): boolean {
  return Boolean(value && typeof value === 'object' && 'roadLayout' in value &&
    value.roadLayout && typeof value.roadLayout === 'object' &&
    'version' in value.roadLayout && value.roadLayout.version === DRIFT_ROAD_LAYOUT_VERSION)
}

function validStoredDriftLayout(value: unknown): value is { points: readonly unknown[] } {
  return Boolean(value && typeof value === 'object' &&
    'version' in value && value.version === DRIFT_ROAD_LAYOUT_VERSION &&
    'points' in value && Array.isArray(value.points) && !('splits' in value))
}

function validStoredLayout(value: unknown): value is { points: readonly unknown[]; splits: readonly unknown[] } {
  return Boolean(value && typeof value === 'object' &&
    'version' in value && value.version === ROAD_LAYOUT_VERSION &&
    'points' in value && Array.isArray(value.points) &&
    'splits' in value && Array.isArray(value.splits) && value.splits.length)
}
