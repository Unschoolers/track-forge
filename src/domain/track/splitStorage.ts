import type { RoadSplit, Track } from '../model.js'
import { encodeTrackZones, type EncodedTrack } from './sceneryZonesCodec.js'

const ROAD_LAYOUT_VERSION = 1

type StoredSplitCourse = Omit<EncodedTrack, 'points' | 'splits'> & {
  readonly roadLayout: {
    readonly version: typeof ROAD_LAYOUT_VERSION
    readonly points: Track['points']
    readonly splits: readonly RoadSplit[]
  }
}

/** Older raw-track readers require top-level points, so they reject split courses. */
export function encodeStoredCourse(track: Track): EncodedTrack | StoredSplitCourse {
  const encoded = encodeTrackZones(track)
  if (!encoded.splits?.length) return encoded
  const { points, splits, ...metadata } = encoded
  return { ...metadata, roadLayout: { version: ROAD_LAYOUT_VERSION, points, splits } }
}

export function unpackStoredCourse(value: unknown): unknown {
  if (!value || typeof value !== 'object' || !('roadLayout' in value)) return value
  const { roadLayout, ...metadata } = value
  if ('points' in metadata || 'splits' in metadata || !validStoredLayout(roadLayout)) return undefined
  return { ...metadata, points: roadLayout.points, splits: roadLayout.splits }
}

function validStoredLayout(value: unknown): value is { points: readonly unknown[]; splits: readonly unknown[] } {
  return Boolean(value && typeof value === 'object' &&
    'version' in value && value.version === ROAD_LAYOUT_VERSION &&
    'points' in value && Array.isArray(value.points) &&
    'splits' in value && Array.isArray(value.splits) && value.splits.length)
}
