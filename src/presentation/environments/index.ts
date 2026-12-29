import { normalizeTrackEnvironmentId, type TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { CITYSCAPE_ENVIRONMENT } from './cityscape'
import { DESERT_ENVIRONMENT } from './desert'
import { GRASS_ENVIRONMENT, GRASS_SCENERY, getGrassTexture } from './grass'
import { KIDS_ROOM_ENVIRONMENT } from './kidsRoom'
import type { TrackEnvironmentDefinition } from './types'

const grass: TrackEnvironmentDefinition = {
  label: 'Grass', ...GRASS_ENVIRONMENT, scenery: GRASS_SCENERY,
  groundArt: (variant, night) => getGrassTexture(variant, night).map((mark) => ({ kind: 'ellipse' as const, ...mark })),
}

const ENVIRONMENTS: Readonly<Record<TrackEnvironmentId, TrackEnvironmentDefinition>> = {
  grass,
  cityscape: CITYSCAPE_ENVIRONMENT,
  desert: DESERT_ENVIRONMENT,
  'kids-room': KIDS_ROOM_ENVIRONMENT,
}

export function getTrackEnvironment(id?: TrackEnvironmentId): TrackEnvironmentDefinition {
  return ENVIRONMENTS[normalizeTrackEnvironmentId(id)]
}
