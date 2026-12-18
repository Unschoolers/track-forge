import { TOPPER_COLORS, TOPPER_ICONS, type PlayerIdentity } from '@/application/multiplayer/playerIdentity'
import atlasUrl from '@/assets/ui/toppers/atlas.webp?url&no-inline'

// Same local units as the car artwork. +X points toward the nose.
export const ANTENNA = { mountX: -3, mountY: -1, tipY: -19, size: 17 } as const

export const TOPPER_ATLAS_URL = atlasUrl
export const TOPPER_ATLAS_CELL_SIZE = 128
const icons = Object.keys(TOPPER_ICONS)
const colors = Object.keys(TOPPER_COLORS)
export const TOPPER_ATLAS_COLUMNS = icons.length
export const TOPPER_ATLAS_ROWS = colors.length

/** Row-major order: one row for each color, one column for each icon. */
export function topperAtlasFrame(identity: PlayerIdentity): number {
  return colors.indexOf(identity.color) * TOPPER_ATLAS_COLUMNS + icons.indexOf(identity.icon)
}
