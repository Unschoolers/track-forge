import { describe, expect, it } from 'vitest'
import { ZONE_CELL_SIZE, type SceneryZones, type ZoneKind } from '@/domain/track/sceneryZones'
import { citySidewalks } from '@/presentation/environments/citySidewalk'
import type { RoadRibbonQuad } from '@/presentation/environments/roadRibbonQuads'
import { ROAD_GEOMETRY } from '@/domain/config'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { buildRoadRibbonQuads } from '@/presentation/environments/roadRibbonQuads'
import { requireFixture } from '../fixtures/requireFixture'

const track = createStarterTrack(asTrackId('city-sidewalk'), 1)
const { path, ribbon } = buildTrackGeometry(track)
const street = requireFixture(buildRoadRibbonQuads(path, ribbon).find(quad =>
  quad.from.structure === 'surface' && quad.surface === 'street' && !quad.blend,
))

function horizontalQuad(startX: number, endX: number): RoadRibbonQuad {
  const strip = (width: number): RoadRibbonQuad['road'] => [
    { x: startX, y: -width / 2 }, { x: endX, y: -width / 2 }, { x: endX, y: width / 2 }, { x: startX, y: width / 2 },
  ]
  return {
    ...street,
    from: { ...street.from, x: startX, y: 0 },
    to: { ...street.to, x: endX, y: 0 },
    edge: strip(ROAD_GEOMETRY.edgeWidth),
    road: strip(ROAD_GEOMETRY.surfaceWidth),
  }
}

function paint(x: number, y: number, kind: ZoneKind = 'city-old-town', density = 100, seed = 1) {
  return {
    x: Math.floor(x / ZONE_CELL_SIZE),
    y: Math.floor(y / ZONE_CELL_SIZE),
    kind,
    density,
    seed,
  }
}

function key(zones: SceneryZones | undefined, items: readonly RoadRibbonQuad[] = [horizontalQuad(0, 64)]) {
  return citySidewalks(zones)?.key(items)
}

describe('city sidewalk cache identity', () => {
  it('omits empty layers and stays stable when density or seed changes', () => {
    const quad = horizontalQuad(0, 64)
    expect(citySidewalks(undefined)).toBeUndefined()
    expect(citySidewalks([])).toBeUndefined()
    const baseline = requireFixture(citySidewalks([paint(32, 43.5)]))
    expect(baseline.key([quad])).toBe(requireFixture(citySidewalks([paint(32, 43.5, 'city-old-town', 1, 61)])).key([quad]))
    expect(baseline.key([quad])).toBe(requireFixture(citySidewalks([paint(32, 43.5, 'city-old-town', 61, 100)])).key([quad]))
  })

  it('gives each Cityscape kind a distinct local sidewalk identity', () => {
    const kinds = ['city-old-town', 'city-downtown', 'city-industrial', 'city-park', 'spectators'] as const
    const keys = kinds.map(kind => key([paint(32, 43.5, kind)]))
    expect(new Set(keys).size).toBe(kinds.length)
  })

  it('tracks each street side and invalidates erased nearby paint only', () => {
    const quad = horizontalQuad(0, 64)
    const north = [paint(32, 43.5)]
    const south = [paint(32, -43.5)]
    const blank = requireFixture(key([paint(1000, 43.5)]))
    expect(requireFixture(key(north))).not.toBe(requireFixture(key(south)))
    expect(requireFixture(key(north))).not.toBe(blank)
    expect(key([...north, ...south])).not.toBe(key(north))
    expect(key([paint(32, 43.5), paint(1000, 43.5, 'city-downtown')], [quad])).toBe(key(north, [quad]))
    const bridge = [{ ...quad, from: { ...quad.from, structure: 'overpass' as const } }]
    expect(key(north, bridge)).toBe(key([paint(1000, 43.5)], bridge))
  })

  it('covers consecutive nearby street quads regardless of brush seed', () => {
    const items = [horizontalQuad(32, 38), horizontalQuad(38, 44), horizontalQuad(44, 50)]
    const zone = paint(48, 125)
    const sparse = [{ ...zone, seed: 255, density: 1 }]
    const distant = [paint(1000, 125)]
    for (const segment of items) expect(key(sparse, [segment])).not.toBe(key(distant, [segment]))
    expect(key(sparse, items)).toBe(key([zone], items))
  })
})
