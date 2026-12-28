import type { WorldBounds } from './groundTexture'
import { MAX_ZONE_ITEM_SIZE, type ZoneItem } from './zonePlacement'
import { ZONE_STAMP_SCALE, zoneSpriteRotation } from './zoneStamps'

const HALF = 0.5
const STAMP_REACH = MAX_ZONE_ITEM_SIZE * ZONE_STAMP_SCALE * Math.SQRT1_2
export const ZONE_CHUNK_SIZE = 256

export function zoneStampBounds(item: ZoneItem): WorldBounds {
  const angle = zoneSpriteRotation(item)
  const extent = item.size * ZONE_STAMP_SCALE * HALF * (Math.abs(Math.cos(angle)) + Math.abs(Math.sin(angle)))
  return { left: item.x - extent, top: item.y - extent, right: item.x + extent, bottom: item.y + extent }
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
