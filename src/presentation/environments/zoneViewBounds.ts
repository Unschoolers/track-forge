import { isOutpost } from './desert/catalog'
import { CURB_ACCESS } from './zoneItem'
import { BOOM } from './harborCrane'
import type { WorldBounds } from './groundTexture'
import { MAX_ZONE_ITEM_SIZE, type ZoneItem } from './zonePlacement'
import { ZONE_STAMP_SCALE, zoneSpriteRotation } from './zoneStamps'

const HALF = 0.5
// The sandstone and root beds fit a disk regardless of the planting angle.
// Outposts need only the square lot plus the lamp bloom and boardwalk.
const HABITAT_RADIUS = .75
const OUTPOST_RADIUS = .59
const DRIVEWAY = { halfWidth: .21, bloom: .08 }
const STAMP_REACH = MAX_ZONE_ITEM_SIZE * Math.max(ZONE_STAMP_SCALE * Math.SQRT1_2, BOOM.reach + BOOM.margin)
export const ZONE_CHUNK_SIZE = 256

export function zoneStampBounds(item: ZoneItem): WorldBounds {
  const angle = zoneSpriteRotation(item)
  const side = isOutpost(item.feature) ? OUTPOST_RADIUS : ZONE_STAMP_SCALE * HALF
  const extent = item.feature === 'mesa' || item.feature === 'palm' ? item.size * HABITAT_RADIUS
    : item.size * side * (Math.abs(Math.cos(angle)) + Math.abs(Math.sin(angle)))
  const bounds = { left: item.x - extent, top: item.y - extent, right: item.x + extent, bottom: item.y + extent }
  if (item.curbAccess && item.curbAccess > side * CURB_ACCESS.unit) {
    // Long service lanes extend past the stamp on the road-facing side only.
    const depth = (item.curbAccess / CURB_ACCESS.unit + DRIVEWAY.bloom) * item.size
    const cos = Math.cos(angle), sin = Math.sin(angle)
    const x = item.x - sin * depth
    const y = item.y + cos * depth
    const dx = item.size * DRIVEWAY.halfWidth * Math.abs(cos)
    const dy = item.size * DRIVEWAY.halfWidth * Math.abs(sin)
    bounds.left = Math.min(bounds.left, x - dx)
    bounds.right = Math.max(bounds.right, x + dx)
    bounds.top = Math.min(bounds.top, y - dy)
    bounds.bottom = Math.max(bounds.bottom, y + dy)
  }
  if (!item.crane) return bounds
  const x = item.x - Math.sin(angle) * BOOM.reach * item.size
  const y = item.y + Math.cos(angle) * BOOM.reach * item.size
  const margin = BOOM.margin * item.size
  return {
    left: Math.min(bounds.left, x - margin), top: Math.min(bounds.top, y - margin),
    right: Math.max(bounds.right, x + margin), bottom: Math.max(bounds.bottom, y + margin),
  }
}

export function zoneItemWindow({ left, top, right, bottom }: WorldBounds): WorldBounds {
  return { left: left - STAMP_REACH, top: top - STAMP_REACH, right: right + STAMP_REACH, bottom: bottom + STAMP_REACH }
}

export function zoneChunkWindow({ left, top, right, bottom }: WorldBounds): WorldBounds {
  return {
    left: Math.floor(left / ZONE_CHUNK_SIZE) * ZONE_CHUNK_SIZE,
    top: Math.floor(top / ZONE_CHUNK_SIZE) * ZONE_CHUNK_SIZE,
    right: (Math.floor(right / ZONE_CHUNK_SIZE) + 1) * ZONE_CHUNK_SIZE,
    bottom: (Math.floor(bottom / ZONE_CHUNK_SIZE) + 1) * ZONE_CHUNK_SIZE,
  }
}

export function sameZoneWindow(first: WorldBounds | undefined, second: WorldBounds): boolean {
  return first?.left === second.left && first.top === second.top && first.right === second.right && first.bottom === second.bottom
}
