import type { Vector2 } from '@/domain/model'
import type { SceneryZones } from '@/domain/track/sceneryZones'
import type { TexturePaint } from '@/domain/track/texturePaint'
import {
  EXPAND_TEXTURE_BOUNDS_REJECTION, EXPAND_TEXTURE_CAPACITY_REJECTION,
  EXPAND_ZONE_BOUNDS_REJECTION, EXPAND_ZONE_CAPACITY_REJECTION, type EditorCommandRejection,
} from './editorConstraints'
import { planTextureExpansion } from './textureExpansion'
import { planZoneExpansion } from './zoneExpansion'

type AppearanceExpansion =
  | { readonly ok: true; readonly texturePaint: TexturePaint; readonly sceneryZones: SceneryZones }
  | { readonly ok: false; readonly rejection: EditorCommandRejection }

/** Both Meadow and hidden Cityscape layers expand using the same road pivot. */
export function planAppearanceExpansion(
  texturePaint: TexturePaint, sceneryZones: SceneryZones, center: Vector2 | undefined,
): AppearanceExpansion {
  const texture = planTextureExpansion(texturePaint, center)
  if (!texture.ok) {
    return { ok: false, rejection: texture.reason === 'bounds' ? EXPAND_TEXTURE_BOUNDS_REJECTION : EXPAND_TEXTURE_CAPACITY_REJECTION }
  }
  const zones = planZoneExpansion(sceneryZones, center)
  if (!zones.ok) {
    return { ok: false, rejection: zones.reason === 'bounds' ? EXPAND_ZONE_BOUNDS_REJECTION : EXPAND_ZONE_CAPACITY_REJECTION }
  }
  return { ok: true, texturePaint: texture.paint, sceneryZones: zones.zones }
}
