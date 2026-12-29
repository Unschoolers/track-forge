import type { SceneryZones } from './sceneryZones.js'
import type { TexturePaint } from './texturePaint.js'
import type { TrackEnvironmentId } from './trackEnvironmentId.js'

/** Cosmetic layers use the same grid and encoding, but their brush IDs belong
 * to their own environment. The top-level legacy fields remain Meadow-only. */
export interface EnvironmentAppearance {
  readonly texturePaint?: TexturePaint
  readonly sceneryZones?: SceneryZones
}

/** Independent cosmetics, preserved while other environments are active. */
export const NESTED_APPEARANCE_KEYS = ['cityscapeAppearance', 'desertAppearance', 'kidsRoomAppearance'] as const
export type NestedAppearanceLayers = Readonly<Partial<Record<typeof NESTED_APPEARANCE_KEYS[number], EnvironmentAppearance>>>

/** Project only the nested artwork, in the same key order for saves and snapshots. */
export function nestedAppearances(
  source: NestedAppearanceLayers,
  project: (layer: EnvironmentAppearance) => EnvironmentAppearance | undefined = layer => layer,
): NestedAppearanceLayers {
  const layers: Partial<Record<keyof NestedAppearanceLayers, EnvironmentAppearance>> = {}
  for (const key of NESTED_APPEARANCE_KEYS) {
    const layer = source[key]
    const result = layer && project(layer)
    if (result) layers[key] = result
  }
  return layers
}

interface AppearanceSource extends EnvironmentAppearance, NestedAppearanceLayers {
  readonly environmentId?: TrackEnvironmentId
}

const EMPTY_TEXTURE: TexturePaint = []
const EMPTY_ZONES: SceneryZones = []

export function appearanceLayerKey(environmentId: TrackEnvironmentId | undefined): keyof NestedAppearanceLayers | undefined {
  switch (environmentId) {
    case 'cityscape': return 'cityscapeAppearance'
    case 'desert': return 'desertAppearance'
    case 'kids-room': return 'kidsRoomAppearance'
    default: return undefined
  }
}

function visibleAppearance(source: AppearanceSource): EnvironmentAppearance | undefined {
  if (source.environmentId === undefined || source.environmentId === 'grass') return source
  const key = appearanceLayerKey(source.environmentId)
  return key && source[key]
}

/** The returned empty arrays have stable references for change-aware renderers. */
export function activeTexturePaint(source: AppearanceSource): TexturePaint {
  return visibleAppearance(source)?.texturePaint ?? EMPTY_TEXTURE
}

export function activeSceneryZones(source: AppearanceSource): SceneryZones {
  return visibleAppearance(source)?.sceneryZones ?? EMPTY_ZONES
}

/** A track export omits a layer when both cosmetic grids are empty. */
export function nonEmptyAppearance(appearance: EnvironmentAppearance | undefined): EnvironmentAppearance | undefined {
  if (!appearance) return
  const { texturePaint, sceneryZones } = appearance
  if (!texturePaint?.length && !sceneryZones?.length) return
  return {
    ...(texturePaint?.length ? { texturePaint } : {}),
    ...(sceneryZones?.length ? { sceneryZones } : {}),
  }
}
