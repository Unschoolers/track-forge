import { describe, expect, it } from 'vitest'
import { ZONE_CELL_SIZE, type SceneryZones, type ZoneKind } from '@/domain/track/sceneryZones'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { zoneCellIndex } from '@/domain/track/zoneCellIndex'
import { buildRoadRibbonQuads, type RoadRibbonQuad } from '@/presentation/environments/roadRibbonQuads'
import { roadsideZones } from '@/presentation/environments/roadsideZones'
import { roomBands, roomRoadside } from '@/presentation/environments/kidsRoom/roadside'
import { requireFixture } from '../fixtures/requireFixture'

const geometry = buildTrackGeometry(createStarterTrack(asTrackId('kids-room-roadside'), 1))
const quads = buildRoadRibbonQuads(geometry.path, geometry.ribbon)
const street = requireFixture(quads.find(quad => quad.from.structure === 'surface' && quad.to.structure === 'surface'))

function paint(x: number, y: number, kind: ZoneKind = 'kids-cozy') {
  return { x: Math.floor(x / ZONE_CELL_SIZE), y: Math.floor(y / ZONE_CELL_SIZE), kind, density: 100, seed: 1 }
}

function cellAt(quad: RoadRibbonQuad, side: 0 | 1, across: number, along = 0, kind: ZoneKind = 'kids-cozy') {
  const center = { x: (quad.from.x + quad.to.x) / 2, y: (quad.from.y + quad.to.y) / 2 }
  const first = side === 0 ? 0 : 3
  const second = side === 0 ? 1 : 2
  const edge = {
    x: (quad.edge[first]?.x ?? center.x) / 2 + (quad.edge[second]?.x ?? center.x) / 2,
    y: (quad.edge[first]?.y ?? center.y) / 2 + (quad.edge[second]?.y ?? center.y) / 2,
  }
  const nx = (edge.x - center.x) / Math.hypot(edge.x - center.x, edge.y - center.y)
  const ny = (edge.y - center.y) / Math.hypot(edge.x - center.x, edge.y - center.y)
  return paint(center.x + nx * across - ny * along, center.y + ny * across + nx * along, kind)
}

function key(zones: SceneryZones, items: readonly RoadRibbonQuad[] = [street]) {
  return roomRoadside(zones, false, geometry.path)?.key(items)
}

describe('Kids’ Room roadside bands', () => {
  it('keeps the room layers and filters mixed Meadow strokes before the road bake', () => {
    const room = [paint(0, 32, 'kids-bedtime'), paint(0, 64, 'spectators')]
    const meadow = [paint(0, 96, 'small-town')]
    const mixed = [...room, ...meadow]
    expect(roadsideZones('kids-room', meadow)).toBeUndefined()
    expect(roadsideZones('kids-room', room)).toBe(room)
    const selected = roadsideZones('kids-room', mixed)
    expect(selected).toEqual(room)
    expect(roadsideZones('kids-room', mixed)).toBe(selected)
  })

  it('samples both sides independently, keeps thin paint, and preserves side paint order', () => {
    const left = cellAt(street, 0, 78)
    const right = cellAt(street, 1, 78, 0, 'kids-crafts')
    const bands = roomBands(zoneCellIndex([left, right]), street)
    expect(bands.map(band => band.kind)).toEqual(['kids-cozy', 'kids-crafts'])
    expect(bands.map(band => band.side)).toEqual([[0, 1], [3, 2]])

    const thin = roomBands(zoneCellIndex([left]), street)
    expect(thin).toHaveLength(1)
    expect(thin[0]?.opacity).toBeLessThan(1)
  })

  it('ignores untouched and distant cells and only invalidates the affected tile key', () => {
    const local = cellAt(street, 0, 78)
    const remote = paint(street.to.x + 4096, street.to.y + 4096, 'kids-toys')
    expect(key([local])).not.toBe(key([remote]))
    expect(key([local, remote])).toBe(key([local]))
    expect(key([remote])).toBe(key([paint(street.to.x - 4096, street.to.y - 4096, 'kids-bedtime')]))
    expect(key([])).toBeUndefined()
  })

  it('mirrors the painted verge on wet asphalt even when no tower fits', () => {
    const local = cellAt(street, 0, 78, 0, 'kids-bricks')
    const sides = requireFixture(roomRoadside([local], true, geometry.path))
    const asphalt = { ...street, surface: 'street' } as const
    expect(sides.reflections([asphalt])).toBeTypeOf('function')
    expect(sides.reflections([{ ...asphalt, surface: 'ice' }])).toBeUndefined()
    expect(sides.reflections([{ ...asphalt, surface: 'dirt' }])).toBeUndefined()
    expect(sides.reflections([{ ...asphalt, to: { ...street.to, structure: 'jump' } }])).toBeUndefined()
    const distant = paint(street.to.x + 4096, street.to.y + 4096)
    expect(roomRoadside([distant], false, geometry.path)?.reflections([asphalt])).toBeUndefined()
  })

  it('ignores roadside paint on bridges and jumps', () => {
    const local = cellAt(street, 0, 78)
    const overpassStructure: 'overpass' = 'overpass'
    const jumpStructure: 'jump' = 'jump'
    const overpass = { ...street, from: { ...street.from, structure: overpassStructure } }
    const jump = { ...street, to: { ...street.to, structure: jumpStructure } }
    expect(roomBands(zoneCellIndex([local]), overpass)).toEqual([])
    expect(roomBands(zoneCellIndex([local]), jump)).toEqual([])
    expect(key([local], [overpass])).toBe(key([paint(street.to.x + 4096, street.to.y + 4096)], [overpass]))
  })
})
