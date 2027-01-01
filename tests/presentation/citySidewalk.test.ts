import { roadsideZones } from '@/presentation/environments/roadsideZones'
import { describe, expect, it } from 'vitest'
import { ZONE_CELL_SIZE, type SceneryZones, type ZoneKind } from '@/domain/track/sceneryZones'
import { citySidewalks } from '@/presentation/environments/citySidewalk'
import { streetFixture } from '@/presentation/environments/boulevardFixtures'
import { streetSpan } from '@/presentation/environments/streetFrontages'
import { ROAD_GEOMETRY } from '@/domain/config'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { buildRoadRibbonQuads, type RoadRibbonQuad } from '@/presentation/environments/roadRibbonQuads'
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

describe('Cityscape curb transitions', () => {
  it('widens only the commercial side and keeps both at the same road edge', () => {
    const quad = horizontalQuad(32, 38)
    const walks = requireFixture(citySidewalks([paint(35, -85, 'city-downtown'), paint(35, 85, 'city-old-town')]))
    const [commercial, residential] = walks.overview(quad, false)
    const edge = ROAD_GEOMETRY.edgeWidth / 2
    expect(commercial?.points.map(p => p.y)).toEqual([-edge, -edge, -edge - 27, -edge - 27])
    expect(residential?.points.map(p => p.y)).toEqual([edge, edge, edge + 20, edge + 20])
  })

  it('keeps an asphalt frontage where a diagonal commercial cell just clips the curb', () => {
    const strip = [horizontalQuad(0, 6), horizontalQuad(32, 38), horizontalQuad(64, 70)]
    const yard = [0, 32, 64].map(x => paint(x, 75, 'city-industrial'))
    const fringe = paint(32, 44, 'city-downtown')
    expect(key([...yard, fringe], strip)).toBe(key(yard, strip))
    expect(key([fringe], strip)).not.toBe(key(yard, strip))
  })

  it('retains the fixtures on both sides of a bend after a density change and shuffle', () => {
    const bend = buildRoadRibbonQuads(path, ribbon).filter(q => q.from.structure === 'surface')
    const cells = bend.flatMap(q => [
      paint(q.edge[0].x, q.edge[0].y, 'city-industrial'),
      paint(q.edge[3].x, q.edge[3].y, 'city-downtown'),
    ])
    const full = requireFixture(citySidewalks(cells, path)).key(bend)
    const sparse = cells.map(cell => ({ ...cell, density: 1, seed: 45 }))
    expect(full).not.toBe(requireFixture(citySidewalks(cells)).key(bend))
    expect(requireFixture(citySidewalks(sparse, path)).key(bend)).toBe(full)
  })

  it('projects only lit fixtures on the painted side of grounded asphalt', () => {
    const straight = buildTrackGeometry({
      routeKind: 'point-to-point', terrain: { cellSize: ZONE_CELL_SIZE, cells: [] },
      points: [{ x: 0, y: 0, surface: 'street' }, { x: 600, y: 0, surface: 'street' }],
    })
    const quads = buildRoadRibbonQuads(straight.path, straight.ribbon)
    const cells = Array.from({ length: 24 }, (_, i) => paint((i - 2) * ZONE_CELL_SIZE, -72, 'desert-strip'))
    const walk = requireFixture(citySidewalks(cells, straight.path))
    const lights = walk.lights(quads)
    expect(new Set(lights.map(light => light.color)).size).toBeGreaterThan(1)
    for (const { at, angle } of lights) {
      expect(at.y).toBeGreaterThan(-ROAD_GEOMETRY.surfaceWidth / 2)
      expect(at.y).toBeLessThan(0)
      expect(angle).toBeCloseTo(0)
    }
    expect(walk.lights(quads.map(quad => ({ ...quad, surface: 'ice' })))).toEqual([])
    expect(walk.lights(quads.map(quad => ({ ...quad, from: { ...quad.from, structure: 'overpass' } })))).toEqual([])
  })

  it('keeps lighting and tree pits between addresses and leaves the dock gates clear', () => {
    const straight = buildTrackGeometry({
      routeKind: 'point-to-point',
      points: [{ x: 0, y: 0, surface: 'street' }, { x: 500, y: 0, surface: 'street' }],
      terrain: { cellSize: ZONE_CELL_SIZE, cells: [] },
    })
    const sections = buildRoadRibbonQuads(straight.path, straight.ribbon).map(quad =>
      requireFixture(streetSpan(straight.path, quad.from, true)))
    const docks = sections.map(span => streetFixture(span, true))
    const plaza = sections.map(span => streetFixture(span, false))
    expect(docks).toEqual(expect.arrayContaining(['post', 'light', 'rail']))
    expect(plaza).toEqual(expect.arrayContaining(['tree', 'lamp']))
    const gates = sections.filter(span => Math.abs(span.start) > 35)
    expect(gates.length).toBeGreaterThan(0)
    for (const gate of gates) {
      expect(streetFixture(gate, true)).toBeUndefined()
      expect(streetFixture(gate, false)).toBeUndefined()
    }
  })
})

describe('Desert boulevard', () => {
  it('tapers both ends of only the painted side while retaining full width inside', () => {
    const walks = requireFixture(citySidewalks([paint(48, 85, 'desert-strip')]))
    const edge = ROAD_GEOMETRY.edgeWidth / 2
    const segments = [[0, 16], [16, 32], [32, 64], [64, 80], [80, 96]] as const
    const widths = segments.map(([start, end]) => {
      const strips = walks.overview(horizontalQuad(start, end), true)
      expect(strips).toHaveLength(1)
      const [a, b, c, d] = requireFixture(strips[0]).points
      expect(a.y).toBe(edge)
      expect(b.y).toBe(edge)
      return [d.y - edge, c.y - edge]
    })
    expect(widths).toEqual([[0, 13.5], [13.5, 27], [27, 27], [27, 13.5], [13.5, 0]])
    expect(walks.overview(horizontalQuad(96, 112), true)).toEqual([])
  })

  it('invalidates the feathered tile and allows overview fixtures only along the painted stroke', () => {
    const before = paint(48, -85, 'desert-strip')
    const moved = paint(112, -85, 'desert-strip')
    const taper = horizontalQuad(16, 32)
    const painted = horizontalQuad(32, 64)
    const distant = horizontalQuad(256, 272)
    const walks = requireFixture(citySidewalks([before]))
    const faded = requireFixture(walks.overview(taper, true)[0])
    const lit = requireFixture(walks.overview(painted, true)[0])
    expect(faded.litAt?.(0.5)).toBe(false)
    expect(lit.litAt?.(0.5)).toBe(true)
    expect(key([before], [taper])).not.toBe(key([moved], [taper]))
    expect(key([before], [distant])).toBe(key([moved], [distant]))
  })

  it('caches just the Strip and leaves Rally, oasis, other environments and bridges clear', () => {
    const strip = paint(35, -85, 'desert-strip')
    const other = [paint(35, 85, 'spectators'), paint(35, 55, 'desert-oasis')]
    const layer = [strip, ...other]
    const selected = roadsideZones('desert', layer)
    expect(selected).toEqual([strip])
    expect(roadsideZones('desert', layer)).toBe(selected)
    expect(roadsideZones('desert', selected)).toBe(selected)
    expect(roadsideZones('desert', other)).toBeUndefined()
    expect(roadsideZones('grass', other)).toBeUndefined()
    expect(roadsideZones('cityscape', other)).toEqual(other.filter(cell => cell.kind === 'spectators'))
    const walks = requireFixture(citySidewalks(selected))
    const quad = horizontalQuad(32, 38)
    const edge = ROAD_GEOMETRY.edgeWidth / 2
    const night = walks.overview(quad, true)
    expect(night).toHaveLength(1)
    expect(night[0]?.points.map(p => p.y)).toEqual([-edge, -edge, -edge - 27, -edge - 27])
    expect(night[0]?.fill).not.toEqual(walks.overview(quad, false)[0]?.fill)
    expect(walks.overview({ ...quad, from: { ...quad.from, structure: 'overpass' } }, true)).toEqual([])
  })
})

describe('Meadow roadside verges', () => {
  const kinds = ['pasture', 'orchard', 'small-town'] as const

  it('selects only Meadow verge brushes on grass and preserves valid Cityscape layers', () => {
    const fields = kinds.map((kind, index) => paint(35 + index * ZONE_CELL_SIZE, -85, kind))
    const city = [paint(35, 85, 'city-park')]
    const mixed = [...fields, ...city, paint(35, 85, 'forest')]
    const selected = roadsideZones('grass', mixed)
    expect(selected).toEqual(fields)
    expect(roadsideZones('grass', mixed)).toBe(selected)
    expect(roadsideZones('grass', selected)).toBe(selected)
    expect(roadsideZones('grass', [paint(35, 85, 'spectators')])).toBeUndefined()
    expect(roadsideZones('cityscape', city)).toBe(city)
    expect(roadsideZones('cityscape', mixed)).toEqual(city)
    for (const environment of ['cityscape', 'desert', 'kids-room'] as const) {
      expect(roadsideZones(environment, fields)).toBeUndefined()
    }
  })

  it.each(kinds)('places the %s verge on its painted side and clears bridge transitions', kind => {
    const quad = horizontalQuad(32, 38)
    const field = paint(35, -85, kind)
    const distant = paint(1000, -85, kind)
    const walks = requireFixture(citySidewalks([field, distant]))
    const [verge] = walks.overview(quad, false)
    expect(walks.overview(quad, false)).toHaveLength(1)
    expect(verge?.kind).toBe(kind)
    expect(verge?.points.every(point => point.y <= -ROAD_GEOMETRY.edgeWidth / 2)).toBe(true)
    expect(walks.overview(quad, true)[0]?.fill).not.toBe(verge?.fill)
    expect(walks.overview({ ...quad, from: { ...quad.from, structure: 'overpass' } }, false)).toEqual([])
    expect(walks.overview({ ...quad, to: { ...quad.to, structure: 'overpass' } }, false)).toEqual([])

    const originalKey = walks.key([quad])
    expect(key([{ ...field, density: 1, seed: 255 }, { ...distant, kind: 'orchard' }], [quad])).toBe(originalKey)
    expect(key([paint(35, 85, kind), distant], [quad])).not.toBe(originalKey)
    expect(key([distant], [quad])).not.toBe(originalKey)
  })
})
