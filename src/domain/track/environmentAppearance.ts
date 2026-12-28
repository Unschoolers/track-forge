import type { SceneryZones } from './sceneryZones.js'
import type { TexturePaint } from './texturePaint.js'
import type { TrackEnvironmentId } from './trackEnvironmentId.js'

/** Cosmetic layers use the same grid and encoding, but their brush IDs belong
 * to their own environment. The top-level legacy fields remain Meadow-only. */
export interface CityscapeAppearance {
  readonly texturePaint?: TexturePaint
  readonly sceneryZones?: SceneryZones
}

interface AppearanceSource extends CityscapeAppearance {
  readonly environmentId?: TrackEnvironmentId
  readonly cityscapeAppearance?: CityscapeAppearance
}

const EMPTY_TEXTURE: TexturePaint = []
const EMPTY_ZONES: SceneryZones = []

function visibleAppearance(source: AppearanceSource): CityscapeAppearance | undefined {
  switch (source.environmentId) {
    case undefined:
    case 'grass': return source
    case 'cityscape': return source.cityscapeAppearance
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
export function nonEmptyCityscapeAppearance(appearance: CityscapeAppearance | undefined): CityscapeAppearance | undefined {
  if (!appearance) return
  const { texturePaint, sceneryZones } = appearance
  if (!texturePaint?.length && !sceneryZones?.length) return
  return {
    ...(texturePaint?.length ? { texturePaint } : {}),
    ...(sceneryZones?.length ? { sceneryZones } : {}),
  }
}
