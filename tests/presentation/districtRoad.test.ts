import { describe, expect, it, vi } from 'vitest'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { ZONE_CELL_SIZE, type ZoneKind } from '@/domain/track/sceneryZones'
import { districtRoadStyles, districtRoadColor } from '@/presentation/environments/districtRoad'
import { districtRoadPaint } from '@/presentation/environments/districtRoadPaint'
import { buildRoadRibbonQuads } from '@/presentation/environments/roadRibbonQuads'
import { requireFixture } from '../fixtures/requireFixture'

const track = createStarterTrack(asTrackId('city-road'), 1)
const { path, ribbon } = buildTrackGeometry(track)
const quads = buildRoadRibbonQuads(path, ribbon)
const street = requireFixture(quads.find(quad => quad.from.structure === 'surface' && quad.surface === 'street' && !quad.blend))

function neighborhood(kind: ZoneKind, point = { x: 0, y: 0 }) {
  return Array.from({ length: 100 }, (_, i) => ({
    x: Math.floor(point.x / ZONE_CELL_SIZE) + i % 10 - 5,
    y: Math.floor(point.y / ZONE_CELL_SIZE) + Math.floor(i / 10) - 5, kind, density: 100, seed: 1,
  }))
}

describe('district street materials', () => {
  it('keeps the default for unpainted roads, parks, spectators and distant paint', () => {
    expect(districtRoadStyles([])).toBeUndefined()
    expect(districtRoadStyles(undefined)).toBeUndefined()
    expect(districtRoadColor(0xabcdef, undefined, false)).toBe(0xabcdef)
    const query = requireFixture(districtRoadStyles([...neighborhood('city-park'), ...neighborhood('spectators', { x: 384, y: 0 })]))
    expect(query({ x: 150, y: 0 })).toBeUndefined()
    expect(districtRoadStyles(neighborhood('city-old-town'))?.({ x: 500, y: 0 })).toBeUndefined()
  })

  it('blends across both sides of a district boundary with stable sampling in either direction', () => {
    const cells = neighborhood('city-old-town').map(cell => cell.x < 0 ? cell : { ...cell, kind: 'city-industrial' as const })
    const sample = requireFixture(districtRoadStyles(cells))
    const center = requireFixture(sample({ x: 0, y: 0 }))
    expect(center.stone).toBeCloseTo(.5)
    expect(center.docks).toBeCloseTo(.5)
    expect(districtRoadColor(0, center, true)).not.toBe(districtRoadColor(0, center, false))
    const left = requireFixture(sample({ x: -32, y: 0 }))
    const right = requireFixture(sample({ x: 32, y: 0 }))
    expect(left.stone).toBeGreaterThan(center.stone)
    expect(right.stone).toBeLessThan(center.stone)
    expect(left.stone).toBeCloseTo(right.docks)
    expect(districtRoadStyles(cells.reverse())?.({ x: 0, y: 0 })).toEqual(center)
  })

  it('changes only affected tile identities, leaving surface transitions and structures intact', () => {
    const materials = vi.fn((): never => { throw new Error('Tile keys must not allocate textures') })
    const stone = requireFixture(districtRoadPaint(neighborhood('city-old-town', street.from), materials))
    const offices = requireFixture(districtRoadPaint(neighborhood('city-downtown', street.from), materials))
    const before = JSON.stringify(street)
    expect(stone.key([street])).not.toBe(offices.key([street]))
    const skipped = [
      ...(['ice', 'dirt'] as const).map(surface => ({ ...street, surface, from: { ...street.from, surface } })),
      { ...street, from: { ...street.from, structure: 'overpass' as const } },
      { ...street, blend: { before: 'street' as const, after: 'ice' as const, radius: 8, offset: 0 } },
    ]
    expect(stone.key(skipped)).toEqual(offices.key(skipped))
    expect(JSON.stringify(street)).toBe(before)
    expect(materials).not.toHaveBeenCalled()
  })
})
