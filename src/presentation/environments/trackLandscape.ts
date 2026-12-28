import type { Track } from '@/domain/model'
import { isSeededTrack } from '@/domain/track/trackCreator'
import type { SceneryProp } from '@/domain/track/trackEnvironment'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { buildRoadsideLandscape } from './roadsideLandscape'

const EMPTY: readonly SceneryProp[] = []
type LandscapeSource = Pick<Track, 'scenery' | 'trees' | 'environmentId'>

/** Preserve authored indices for picking and drag previews. Generated artwork
 * never enters the draft, validation, collision geometry or saved track. */
export function sceneryForView(track: Track | null, source: LandscapeSource, geometry: TrackGeometry): readonly SceneryProp[] {
  const authored = source.scenery ?? EMPTY
  if (!geometry.ribbon.length || (track && isSeededTrack(track))) return authored
  const landscape = buildRoadsideLandscape(source, geometry)
  return landscape.length ? [...authored, ...landscape] : authored
}

/** Only presentation consumers (including reflected imagery) receive this view. */
export function trackForView(track: Track, geometry: TrackGeometry): Track {
  const scenery = sceneryForView(track, track, geometry)
  return scenery === (track.scenery ?? EMPTY) ? track : { ...track, scenery }
}
