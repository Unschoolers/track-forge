import type { Vector2 } from '@/domain/model'
import { NESTED_APPEARANCE_KEYS, type EnvironmentAppearance, type NestedAppearanceLayers } from '@/domain/track/environmentAppearance'
import {
  EXPAND_TEXTURE_BOUNDS_REJECTION, EXPAND_TEXTURE_CAPACITY_REJECTION,
  EXPAND_ZONE_BOUNDS_REJECTION, EXPAND_ZONE_CAPACITY_REJECTION, type EditorCommandRejection,
} from './editorConstraints'
import { planTextureExpansion } from './textureExpansion'
import { planZoneExpansion } from './zoneExpansion'

type AppearanceExpansion<T> =
  | { readonly ok: true; readonly appearance: T }
  | { readonly ok: false; readonly rejection: EditorCommandRejection }

function expandLayer(appearance: EnvironmentAppearance, center: Vector2 | undefined): AppearanceExpansion<Required<EnvironmentAppearance>> {
  const texture = planTextureExpansion(appearance.texturePaint ?? [], center)
  if (!texture.ok) {
    return { ok: false, rejection: texture.reason === 'bounds' ? EXPAND_TEXTURE_BOUNDS_REJECTION : EXPAND_TEXTURE_CAPACITY_REJECTION }
  }
  const zones = planZoneExpansion(appearance.sceneryZones ?? [], center)
  if (!zones.ok) {
    return { ok: false, rejection: zones.reason === 'bounds' ? EXPAND_ZONE_BOUNDS_REJECTION : EXPAND_ZONE_CAPACITY_REJECTION }
  }
  return { ok: true, appearance: { texturePaint: texture.paint, sceneryZones: zones.zones } }
}

/** All environment layers expand using the same road pivot. */
export function planAppearanceExpansion(
  source: EnvironmentAppearance & NestedAppearanceLayers, center: Vector2 | undefined,
): AppearanceExpansion<Required<EnvironmentAppearance> & NestedAppearanceLayers> {
  const meadow = expandLayer(source, center)
  if (!meadow.ok) return meadow
  const nested: Partial<Record<keyof NestedAppearanceLayers, EnvironmentAppearance>> = {}
  for (const key of NESTED_APPEARANCE_KEYS) {
    const layer = source[key]
    if (!layer) continue
    const expanded = expandLayer(layer, center)
    if (!expanded.ok) return expanded
    nested[key] = expanded.appearance
  }
  return { ok: true, appearance: { ...meadow.appearance, ...nested } }
}
