import type { Vector2 } from '@/domain/geometry/vector2'
import { type ZoneCell, ZONE_CELL_HALF_SIZE, ZONE_CELL_SIZE, type ZoneKind } from '@/domain/track/sceneryZones'
import type { ZoneFeature } from './zoneItem'

export interface ZoneRejection extends Vector2 {
  readonly kind: ZoneKind
  readonly feature: ZoneFeature
  readonly reason: 'density' | 'room' | 'road' | 'distance' | 'surface' | 'obstacle' | 'spacing' | 'site'
}

export type ZoneRejectionSink = (event: ZoneRejection) => void

export function rejectZoneCell(
  reject: ZoneRejectionSink, cell: ZoneCell, feature: ZoneFeature, reason: ZoneRejection['reason'], position?: Vector2,
): void {
  reject({
    kind: cell.kind, feature, reason,
    x: position?.x ?? cell.x * ZONE_CELL_SIZE + ZONE_CELL_HALF_SIZE,
    y: position?.y ?? cell.y * ZONE_CELL_SIZE + ZONE_CELL_HALF_SIZE,
  })
}
