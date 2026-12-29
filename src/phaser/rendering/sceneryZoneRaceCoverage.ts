import { ZONE_CELL_SIZE, type SceneryZones, zoneCellKey } from '@/domain/track/sceneryZones'
import type { RoadPath } from '@/domain/track/roadPathTypes'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import { ZONE_CHUNK_SIZE, zoneItemWindow } from '@/presentation/environments/zoneViewBounds'

export const MAX_RACE_ZONE_TEXTURES = 8192
export const ROAD_DETAIL_CHUNKS = 3
// Preserve a second band for excursions beyond the camera's normal roadside view.
export const OFF_ROAD_CHUNKS = ROAD_DETAIL_CHUNKS + ROAD_DETAIL_CHUNKS
const CELLS_PER_CHUNK = ZONE_CHUNK_SIZE / ZONE_CELL_SIZE

export interface ZoneRaceCoverage {
  readonly distanceByTile: ReadonlyMap<string, number>
  readonly placementWindow?: WorldBounds
  readonly restrictToRoute?: boolean
}

function spansTooManyChunks(zones: SceneryZones): boolean {
  if (zones.length <= MAX_RACE_ZONE_TEXTURES) return false
  const tiles = new Set<string>()
  for (const cell of zones) {
    tiles.add(zoneCellKey(Math.floor(cell.x / CELLS_PER_CHUNK), Math.floor(cell.y / CELLS_PER_CHUNK)))
    if (tiles.size > MAX_RACE_ZONE_TEXTURES) return true
  }
  return false
}

function visitRoadTiles(path: RoadPath, visit: (x: number, y: number) => void): void {
  const visited = new Set<string>()
  for (const route of [path, ...path.splits?.map(split => split.path) ?? []]) {
    for (const point of route.points) {
      const x = Math.floor(point.x / ZONE_CHUNK_SIZE)
      const y = Math.floor(point.y / ZONE_CHUNK_SIZE)
      const key = zoneCellKey(x, y)
      if (visited.has(key)) continue
      visited.add(key)
      visit(x, y)
    }
  }
}

function addCoverage(distances: Map<string, number>, x: number, y: number): void {
  for (let dy = -OFF_ROAD_CHUNKS; dy <= OFF_ROAD_CHUNKS; dy += 1) {
    for (let dx = -OFF_ROAD_CHUNKS; dx <= OFF_ROAD_CHUNKS; dx += 1) {
      const key = zoneCellKey(x + dx, y + dy)
      const distance = Math.max(Math.abs(dx), Math.abs(dy))
      if (distance < (distances.get(key) ?? Infinity)) distances.set(key, distance)
    }
  }
}

/** Road samples are already spaced more finely than a chunk, including each split arm. */
export function zoneRaceCoverage(path: RoadPath, zones: SceneryZones): ZoneRaceCoverage {
  const distanceByTile = new Map<string, number>()
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
  visitRoadTiles(path, (x, y) => {
    addCoverage(distanceByTile, x, y)
    left = Math.min(left, (x - OFF_ROAD_CHUNKS) * ZONE_CHUNK_SIZE)
    top = Math.min(top, (y - OFF_ROAD_CHUNKS) * ZONE_CHUNK_SIZE)
    right = Math.max(right, (x + OFF_ROAD_CHUNKS + 1) * ZONE_CHUNK_SIZE)
    bottom = Math.max(bottom, (y + OFF_ROAD_CHUNKS + 1) * ZONE_CHUNK_SIZE)
  })
  if (!distanceByTile.size) return { distanceByTile }
  // Keep the whole infield plus an excursion margin. An enormous painted backdrop
  // outside the circuit should not dominate the wait for the countdown.
  return {
    distanceByTile, placementWindow: zoneItemWindow({ left, top, right, bottom }),
    restrictToRoute: spansTooManyChunks(zones),
  }
}
