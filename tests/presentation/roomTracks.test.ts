import { expect, it } from 'vitest'
import type { TerrainKind, TerrainMap } from '@/domain/model'
import { MAX_ZONE_DENSITY, ZONE_CELL_SIZE, ZONE_WORLD_LIMIT, type ZoneCell } from '@/domain/track/sceneryZones'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { zoneCellIndex } from '@/domain/track/zoneCellIndex'
import { roomActions } from '@/presentation/environments/kidsRoom/roomActions'
import { roomTracks, type RoomTrack } from '@/presentation/environments/kidsRoom/roomTracks'
import { requireFixture } from '../fixtures/requireFixture'
import { splitStage } from '../fixtures/splitStage'

const RAIL_Y = 236
const ROW_PERIOD = 640
const HALF_BAND = 38
const dry: TerrainMap = { cellSize: ZONE_CELL_SIZE, cells: [] }
const empty = buildTrackGeometry({ points: [], terrain: dry })
const maskedKinds: readonly TerrainKind[] = ['water', 'hill']

function paint(start: number, width: number, y = RAIL_Y): ZoneCell[] {
  const top = Math.floor((y - HALF_BAND) / ZONE_CELL_SIZE)
  const bottom = Math.floor((y + HALF_BAND) / ZONE_CELL_SIZE)
  const rows = bottom - top + 1
  return Array.from({ length: width * rows }, (_, i) => ({
    x: start + i % width, y: top + Math.floor(i / width), kind: 'kids-toys', seed: 1, density: MAX_ZONE_DENSITY,
  }))
}

function occupies({ x, length }: RoomTrack, position: number): boolean {
  return x - length / 2 <= position && x + length / 2 >= position
}

it('requires paint across the entire rail band and insets each usable end', () => {
  const cells = paint(-7, 15)
  const top = Math.floor((RAIL_Y - HALF_BAND) / ZONE_CELL_SIZE)
  const broken = cells.map((cell): ZoneCell => cell.x === 0 && cell.y === top ? { ...cell, kind: 'kids-bricks' } : cell)

  expect(roomTracks(zoneCellIndex(broken), empty)).toEqual([
    { x: -112, y: RAIL_Y, length: 204 },
    { x: 144, y: RAIL_Y, length: 204 },
  ])
  expect(roomTracks(zoneCellIndex(paint(0, 5)), empty)).toEqual([])
})

it('splits long painted rows evenly and returns whole spans in signed view windows', () => {
  const far = ZONE_WORLD_LIMIT / ZONE_CELL_SIZE - 6
  const priorY = RAIL_Y - ROW_PERIOD
  const index = zoneCellIndex([...paint(-31, 62), ...paint(far, 6, priorY)].reverse())
  const east = { x: 654.5, y: RAIL_Y, length: 655 }

  expect(roomTracks(index, empty)).toEqual([
    { x: ZONE_WORLD_LIMIT - 96, y: priorY, length: 172 },
    { x: -655, y: RAIL_Y, length: 654 },
    { x: -0.5, y: RAIL_Y, length: 655 },
    east,
  ])
  expect(roomTracks(index, empty, { left: 500, right: 540, top: RAIL_Y + 10, bottom: RAIL_Y + 20 })).toEqual([east])
})

it('keeps the edge of the train band clear of the main road', () => {
  const y = RAIL_Y + 124
  const geometry = buildTrackGeometry({ routeKind: 'point-to-point', terrain: dry, points: [
    { x: -800, y, surface: 'street' },
    { x: 800, y, surface: 'street' },
  ] })

  expect(roomTracks(zoneCellIndex(paint(-20, 40)), geometry)).toEqual([])
})

it('cuts short the usable spans on either side of a compiled road branch', () => {
  const fixture = splitStage()
  const offset = RAIL_Y + 240
  const geometry = buildTrackGeometry({
    ...fixture,
    points: fixture.points.map(point => ({ ...point, y: point.y + offset })),
    splits: requireFixture(fixture.splits).map(split => ({
      ...split, interior: split.interior.map(point => ({ ...point, y: point.y + offset })),
    })),
  })
  const index = zoneCellIndex(paint(0, 50))
  const clear = roomTracks(index, empty)
  const interrupted = roomTracks(index, geometry)

  expect(clear.some(track => occupies(track, 750))).toBe(true)
  expect(interrupted.some(track => occupies(track, 750))).toBe(false)
  expect(interrupted.some(track => occupies(track, 100))).toBe(true)
  expect(interrupted.some(track => occupies(track, 1400))).toBe(true)
})

it.each(maskedKinds)('leaves clearance around nearby %s in the scene mask', (kind) => {
  const index = zoneCellIndex(paint(-12, 25))
  const row = Math.ceil((RAIL_Y + HALF_BAND) / ZONE_CELL_SIZE)
  const geometry = buildTrackGeometry({ points: [], terrain: {
    ...dry, cells: [{ kind, column: 0, row }],
  } })
  const tracks = roomTracks(index, geometry)

  expect(tracks).toHaveLength(2)
  expect(tracks.some(track => occupies(track, 16))).toBe(false)
  expect(tracks.some(track => occupies(track, -100))).toBe(true)
  expect(tracks.some(track => occupies(track, 100))).toBe(true)
})

it('breaks a painted run around an authored obstacle at the center of a column', () => {
  const index = zoneCellIndex(paint(-7, 15))
  const blocked = (x: number, y: number) => x === 16 && y === RAIL_Y

  expect(roomTracks(index, empty, undefined, blocked)).toEqual([
    { x: -112, y: RAIL_Y, length: 204 },
    { x: 144, y: RAIL_Y, length: 204 },
  ])
})

it('plans a single crane for a whole board and leaves obstructed or partially painted sites clear', () => {
  const cells: ZoneCell[] = Array.from({ length: 24 * 15 }, (_, i) => ({
    x: i % 24 - 10, y: Math.floor(i / 24) - 2, kind: 'kids-bricks', seed: 1, density: MAX_ZONE_DENSITY,
  }))
  const index = zoneCellIndex(cells)
  const [crane] = roomActions(index, empty)
  expect(crane).toMatchObject({ action: 'gantry', x: -138, y: 256.5 })
  expect(roomActions(index, empty, undefined, { left: 0, top: 0, right: 240, bottom: 320 })).toEqual([crane])
  expect(roomActions(index, empty, { trees: [{ x: 128, y: 128 }], scenery: [] })).toEqual([])
  expect(roomActions(zoneCellIndex(cells.filter(cell => cell.x !== 5)), empty)).toEqual([])
})

it('leaves the main line open at the location of a hand-placed obstacle', () => {
  const index = zoneCellIndex(paint(-15, 31))
  const actions = roomActions(index, empty, { trees: [{ x: 16, y: RAIL_Y }], scenery: [] })
  expect(actions).toHaveLength(2)
  expect(actions.every(item => item.action === 'express' && !occupies(item, 16))).toBe(true)
})
