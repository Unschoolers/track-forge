import type { ZoneCell, ZoneKind } from '@/domain/track/sceneryZones'

export const LARGE_ZONE_LAYER_CELLS = 32_768
const COLUMNS = 128

export function zoneLayer(kind: ZoneKind, count = LARGE_ZONE_LAYER_CELLS): ZoneCell[] {
  return Array.from({ length: count }, (_, index) => {
    const row = Math.floor(index / COLUMNS)
    return {
      x: index % COLUMNS - COLUMNS / 2,
      y: row - COLUMNS / 2,
      kind,
      density: 70 + row % 30,
      seed: row % 256,
    }
  })
}
