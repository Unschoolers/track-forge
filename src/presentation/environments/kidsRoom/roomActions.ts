import type { Track } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { ZONE_CELL_SIZE, zoneCellKey } from '@/domain/track/sceneryZones'
import type { ZoneCellIndex } from '@/domain/track/zoneCellIndex'
import type { WorldBounds } from '../groundTexture'
import { authoredZoneObstacles, overlapsAuthoredZoneObstacle, zoneRoadLookup } from '../zonePlacementConstraints'
import { BRICK_PIVOT } from './blockStreets'
import { SPACE_SHEET } from './worktop'
import { HIDEOUTS } from './bedCavern'
import { FLOOR_PLAN, PANEL } from './floorPlan'
import { roomTracks } from './roomTracks'

export type RoomObstacles = Pick<Track, 'trees' | 'scenery'>
export interface RoomAction {
  readonly action: 'express' | 'eyes' | 'gantry' | 'sketch'
  readonly x: number
  readonly y: number
  readonly angle: 0
  readonly phase: number
  readonly length: number
}

const HALF = .5
const CLEAR = { radius: 46, curb: 118, rail: 42, seed: 997, row: 37, column: 71 }
const SITE = { left: -92, right: 478, top: -246, bottom: 96 }
const EYES = { left: -32, right: 32, top: -24, bottom: 24 }
const FIXTURES = {
  'kids-bricks': { anchors: [BRICK_PIVOT], area: SITE, action: 'gantry' },
  'kids-bedtime': { anchors: HIDEOUTS, area: EYES, action: 'eyes' },
  'kids-crafts': { anchors: [SPACE_SHEET], area: { left: -142, right: 137, top: -103, bottom: 118 }, action: 'sketch' },
} as const
type Kind = keyof typeof FIXTURES
type Blocked = (x: number, y: number) => boolean

function action(role: RoomAction['action'], x: number, y: number, length: number): RoomAction {
  const phase = Math.abs((x * CLEAR.column + y * CLEAR.row) % CLEAR.seed) / CLEAR.seed
  return { action: role, x, y, length, angle: 0, phase }
}

function siteFits(index: ZoneCellIndex, kind: Kind, x: number, y: number, blocked: Blocked): boolean {
  const { area } = FIXTURES[kind]
  const first = Math.floor((x + area.left) / ZONE_CELL_SIZE)
  const last = Math.floor((x + area.right) / ZONE_CELL_SIZE)
  const bottom = Math.floor((y + area.bottom) / ZONE_CELL_SIZE)
  for (let row = Math.floor((y + area.top) / ZONE_CELL_SIZE); row <= bottom; row++) {
    for (let col = first; col <= last; col++) {
      if (index.kindAt(col, row) !== kind || blocked((col + HALF) * ZONE_CELL_SIZE, (row + HALF) * ZONE_CELL_SIZE)) return false
    }
  }
  return true
}

function hasFixture(kind: string): kind is Kind {
  return Object.hasOwn(FIXTURES, kind)
}

/** Visit a repeated board once, even where a crane straddles tile boundaries. */
function fixtures(index: ZoneCellIndex, blocked: Blocked, window?: WorldBounds): RoomAction[] {
  const result: RoomAction[] = []
  const seen = new Set<string>()
  for (const cell of window ? index.inBounds(window) : index.cells) {
    const { kind } = cell
    if (!hasFixture(kind)) continue
    const { x, y, scale } = FLOOR_PLAN[kind]
    const column = Math.floor((cell.x * ZONE_CELL_SIZE - x) / (PANEL.width * scale))
    const row = Math.floor((cell.y * ZONE_CELL_SIZE - y) / (PANEL.height * scale))
    const key = `${kind}:${zoneCellKey(column, row)}`
    if (seen.has(key)) continue
    seen.add(key)
    for (const point of FIXTURES[kind].anchors) {
      const px = x + scale * (column * PANEL.width + point.x)
      const py = y + scale * (row * PANEL.height + point.y)
      if (!siteFits(index, kind, px, py, blocked)) continue
      result.push(action(FIXTURES[kind].action, px, py, scale))
    }
  }
  return result
}

export function roomActions(index: ZoneCellIndex, geometry: TrackGeometry, source?: RoomObstacles, window?: WorldBounds): RoomAction[] {
  const objects = authoredZoneObstacles(source?.trees ?? [], source?.scenery ?? [], 'kids-room')
  const surface = geometry.path.terrainSurface
  const road = zoneRoadLookup(geometry.path)
  const result = fixtures(index, (x, y) => {
    const point = { x, y }
    return road(point, CLEAR.curb).distance < CLEAR.curb || surface.materialAt(point) === 'water' ||
      surface.heightAt(point) !== 0 || overlapsAuthoredZoneObstacle(objects, point, CLEAR.radius)
  }, window)
  const lines = roomTracks(index, geometry, window, (x, y) => overlapsAuthoredZoneObstacle(objects, { x, y }, CLEAR.rail))
  for (const { x, y, length } of lines) result.push(action('express', x, y, length))
  return result
}
