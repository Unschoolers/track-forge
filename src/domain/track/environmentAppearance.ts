import type { SceneryZones } from './sceneryZones.js'
import type { TexturePaint } from './texturePaint.js'
import type { TrackEnvironmentId } from './trackEnvironmentId.js'

/** Cosmetic layers use the same grid and encoding, but their brush IDs belong
 * to their own environment. The top-level legacy fields remain Meadow-only. */
export interface EnvironmentAppearance {
  readonly texturePaint?: TexturePaint
  readonly sceneryZones?: SceneryZones
}

interface AppearanceSource extends EnvironmentAppearance {
  readonly environmentId?: TrackEnvironmentId
  readonly cityscapeAppearance?: EnvironmentAppearance
  readonly kidsRoomAppearance?: EnvironmentAppearance
}

const EMPTY_TEXTURE: TexturePaint = []
const EMPTY_ZONES: SceneryZones = []

function visibleAppearance(source: AppearanceSource): EnvironmentAppearance | undefined {
  switch (source.environmentId) {
    case undefined:
    case 'grass': return source
    case 'cityscape': return source.cityscapeAppearance
    case 'kids-room': return source.kidsRoomAppearance
    default: return undefined
  }
}

/** The returned empty arrays have stable references for change-aware renderers. */
export function activeTexturePaint(source: AppearanceSource): TexturePaint {
  return visibleAppearance(source)?.texturePaint ?? EMPTY_TEXTURE
}

export function activeSceneryZones(source: AppearanceSource): SceneryZones {
  return visibleAppearance(source)?.sceneryZones ?? EMPTY_ZONES
}

/** A track export omits a layer when both cosmetic grids are empty. */
export function nonEmptyEnvironmentAppearance(appearance: EnvironmentAppearance | undefined): EnvironmentAppearance | undefined {
  if (!appearance) return
  const { texturePaint, sceneryZones } = appearance
  if (!texturePaint?.length && !sceneryZones?.length) return
  return {
    ...(texturePaint?.length ? { texturePaint } : {}),
    ...(sceneryZones?.length ? { sceneryZones } : {}),
  }
}
