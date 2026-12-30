import { WORLD_ELEVATION } from '@/domain/config'
import type { TerrainSurface } from '@/domain/terrain/terrainSurface'
import { ZONE_CELL_HALF_SIZE, ZONE_CELL_SIZE } from '@/domain/track/sceneryZones'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { ZoneCellIndex } from '@/domain/track/zoneCellIndex'
import type { WorldBounds } from '../groundTexture'
import { zoneRoadLookup } from '../zonePlacementConstraints'
import { FLOOR_PLAN, PANEL } from './floorPlan'
import { MAIN_Y } from './railYard'

const TOY_RAILWAY = 'kids-toys'
const PLAN = FLOOR_PLAN[TOY_RAILWAY]
const FIRST_Y = PLAN.y + MAIN_Y * PLAN.scale
const ROW_PERIOD = PANEL.height * PLAN.scale
const HALF_BAND = 38
const END_INSET = 10
const MIN_LENGTH = 160
const MAX_LENGTH = 960
const HALF = 0.5

// Cover each complete column with three road samples, using the farthest
// corner of each sample's rectangle as the extra clearance.
const ROAD_CLEARANCE = 92
const ROAD_BAND_SECTIONS = 3
const ROAD_SAMPLE_HALF_HEIGHT = HALF_BAND / ROAD_BAND_SECTIONS
const ROAD_SAMPLE_OFFSET = HALF_BAND - ROAD_SAMPLE_HALF_HEIGHT
const ROAD_SAMPLE_LIMIT = ROAD_CLEARANCE + Math.hypot(ZONE_CELL_HALF_SIZE, ROAD_SAMPLE_HALF_HEIGHT)
const ROAD_COLUMN_LIMIT = ROAD_CLEARANCE + Math.hypot(ZONE_CELL_HALF_SIZE, HALF_BAND)

// Match the 22-unit terrain stroke in roomScenes and cover the shoreline
// bevels that can extend into an otherwise dry terrain cell.
const TERRAIN_CELL_SIZE = WORLD_ELEVATION.cellSize
const TERRAIN_MASK_RADIUS = 11
const TERRAIN_MARGIN = TERRAIN_MASK_RADIUS + TERRAIN_CELL_SIZE * HALF

export interface RoomTrack {
  readonly x: number
  readonly y: number
  readonly length: number
}

interface RailSpan {
  readonly y: number
  readonly left: number
  right: number
}

type ColumnObstacle = (x: number, y: number) => boolean

function paintedBand(index: ZoneCellIndex, column: number, top: number, bottom: number): boolean {
  for (let row = top; row <= bottom; row++) {
    if (index.kindAt(column, row) !== TOY_RAILWAY) return false
  }
  return true
}

function* paintedColumns(index: ZoneCellIndex, window?: WorldBounds) {
  // Use the top cell of each band as its anchor. Walk authored cells in
  // index order so disconnected paint never creates a world-sized scan.
  for (const cell of index.cells) {
    if (cell.kind !== TOY_RAILWAY) continue
    const rowTop = cell.y * ZONE_CELL_SIZE
    const y = FIRST_Y + Math.ceil((rowTop + HALF_BAND - FIRST_Y) / ROW_PERIOD) * ROW_PERIOD
    if (y - HALF_BAND >= rowTop + ZONE_CELL_SIZE) continue
    if (window && (y + HALF_BAND < window.top || y - HALF_BAND > window.bottom)) continue
    if (paintedBand(index, cell.x, cell.y, Math.floor((y + HALF_BAND) / ZONE_CELL_SIZE))) {
      yield { x: cell.x * ZONE_CELL_SIZE, y }
    }
  }
}

function roadClear(sample: ReturnType<typeof zoneRoadLookup>, x: number, y: number): boolean {
  const distance = sample({ x, y }).distance
  if (distance > ROAD_COLUMN_LIMIT) return true
  return distance > ROAD_SAMPLE_LIMIT &&
    sample({ x, y: y - ROAD_SAMPLE_OFFSET }).distance > ROAD_SAMPLE_LIMIT &&
    sample({ x, y: y + ROAD_SAMPLE_OFFSET }).distance > ROAD_SAMPLE_LIMIT
}

function terrainClear(terrain: TerrainSurface, x: number, y: number, hasHills: boolean): boolean {
  if (terrain.contours.length === 0) return true
  const left = Math.floor((x - ZONE_CELL_HALF_SIZE - TERRAIN_MARGIN) / TERRAIN_CELL_SIZE)
  const right = Math.floor((x + ZONE_CELL_HALF_SIZE + TERRAIN_MARGIN) / TERRAIN_CELL_SIZE)
  const top = Math.floor((y - HALF_BAND - TERRAIN_MARGIN) / TERRAIN_CELL_SIZE)
  const bottom = Math.floor((y + HALF_BAND + TERRAIN_MARGIN) / TERRAIN_CELL_SIZE)
  for (let row = top; row <= bottom; row++) {
    for (let column = left; column <= right; column++) {
      const position = { x: (column + HALF) * TERRAIN_CELL_SIZE, y: (row + HALF) * TERRAIN_CELL_SIZE }
      if (terrain.materialAt(position) === 'water') return false
      if (hasHills && terrain.heightAt(position) > WORLD_ELEVATION.baseHeight) return false
    }
  }
  return true
}

function* safeSpans(index: ZoneCellIndex, geometry: TrackGeometry, window?: WorldBounds, blocked?: ColumnObstacle) {
  const { path } = geometry
  const terrain = path.terrainSurface
  const hasHills = terrain.contours.some(({ kind }) => kind === 'hill')
  let sample: ReturnType<typeof zoneRoadLookup> | undefined
  let run: RailSpan | undefined
  for (const { x, y } of paintedColumns(index, window)) {
    const center = x + ZONE_CELL_HALF_SIZE
    sample ??= zoneRoadLookup(path)
    if (!roadClear(sample, center, y)) continue
    if (!terrainClear(terrain, center, y, hasHills)) continue
    if (blocked?.(center, y)) continue
    if (run && (run.y !== y || x > run.right)) {
      yield run
      run = undefined
    }
    if (run) run.right = x + ZONE_CELL_SIZE
    else run = { y, left: x, right: x + ZONE_CELL_SIZE }
  }
  if (run) yield run
}

/** Bake whole shuttle spans before filtering to the requested view. */
export function roomTracks(index: ZoneCellIndex, geometry: TrackGeometry, window?: WorldBounds, blocked?: ColumnObstacle): RoomTrack[] {
  const tracks: RoomTrack[] = []
  for (const { y, left, right } of safeSpans(index, geometry, window, blocked)) {
    const origin = left + END_INSET
    const usable = right - END_INSET - origin
    if (usable < MIN_LENGTH) continue
    const count = Math.ceil(usable / MAX_LENGTH)
    for (let i = 0; i < count; i++) {
      const start = origin + Math.floor(i * usable / count)
      const end = origin + Math.floor((i + 1) * usable / count)
      if (window && (start > window.right || end < window.left)) continue
      const length = end - start
      tracks.push({ x: start + length * HALF, y, length })
    }
  }
  return tracks
}
