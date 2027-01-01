import { describe, expect, it } from 'vitest'
import type { TrackPoint, Vector2 } from '@/domain/model'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { ROAD_DECORATIONS } from '@/domain/track/roadDecoration'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { CONE_STAMP_OFFSET } from '@/presentation/roadDecorationArt'
import { requireFixture } from '../fixtures/requireFixture'
import {
  buildRoadDecorations,
  type DecorationMark,
  roadDecorationReplacesStripe,
} from '@/presentation/roadDecorations'

function straight(x: number): TrackPoint {
  return { x, y: 0, surface: 'street', curve: 'corner' }
}

function openGeometry(points: readonly TrackPoint[]) {
  return buildTrackGeometry({ points, terrain: EMPTY_TERRAIN, routeKind: 'point-to-point' })
}

function vertices(marks: readonly DecorationMark[]): readonly Vector2[] {
  return marks.flatMap(mark => mark.polygons.flatMap(polygon => polygon.points))
}

function containsPoint(polygon: readonly Vector2[], point: Vector2): boolean {
  const sides = polygon.map((from, index) => {
    const to = requireFixture(polygon[(index + 1) % polygon.length])
    return (to.x - from.x) * (point.y - from.y) - (to.y - from.y) * (point.x - from.x)
  })
  return sides.every(side => side >= 0) || sides.every(side => side <= 0)
}

describe('road decoration presentation', () => {
  const plainRoad = [straight(0), straight(600), straight(1_200)]
  const geometry = openGeometry(plainRoad)

  it.each(ROAD_DECORATIONS)('renders %s on its authored section with complete culling bounds', decoration => {
    // Geometry can be built before the decoration edit and reused as-is.
    const points = [{ ...straight(0), decoration }, straight(600), straight(1_200)]
    const marks = buildRoadDecorations(geometry, points, false)
    expect(marks.length).toBeGreaterThan(0)
    expect(vertices(marks).every(({ x }) => x < 700)).toBe(true)

    for (const { bounds, polygons } of marks) {
      expect(polygons.length).toBeGreaterThan(0)
      const invalidShape = polygons.find(polygon =>
        polygon.points.length < 3 || !(polygon.alpha > 0 && polygon.alpha <= 1),
      )
      const outside = polygons.flatMap(polygon => polygon.points).find(({ x, y }) =>
        !(x >= bounds.left && x <= bounds.right && y >= bounds.top && y <= bounds.bottom),
      )
      expect(invalidShape).toBeUndefined()
      expect(outside).toBeUndefined()
    }
  })

  it.each(ROAD_DECORATIONS)('sets center-stripe replacement for %s only on the authored section', decoration => {
    const points = [{ ...straight(0), decoration }, straight(600), straight(1_200)]
    const first = requireFixture(geometry.path.points[0])
    const last = requireFixture(geometry.path.points.at(-1))
    const additive = decoration === 'cones' || decoration === 'cones-left' || decoration === 'cones-right' || decoration === 'curbs'

    expect(roadDecorationReplacesStripe(first, points)).toBe(!additive)
    expect(roadDecorationReplacesStripe(last, points)).toBe(false)
  })

  it('keeps legacy, unpainted and incomplete roads free of decoration shapes', () => {
    expect(buildRoadDecorations(geometry, plainRoad, false)).toEqual([])
    expect(buildRoadDecorations(geometry, [], true)).toEqual([])
    const onePoint: readonly TrackPoint[] = [{ ...straight(0), decoration: 'crosswalk' }]
    expect(buildRoadDecorations(openGeometry(onePoint), onePoint, false)).toEqual([])
  })

  it('changes the markings palette at night while keeping the same footprint', () => {
    const points: readonly TrackPoint[] = [
      { ...straight(0), decoration: 'crosswalk' }, straight(600), straight(1_200),
    ]
    const day = buildRoadDecorations(geometry, points, false)
    const night = buildRoadDecorations(geometry, points, true)

    expect(vertices(day).length).toBeGreaterThan(0)
    expect(vertices(night)).toEqual(vertices(day))
    expect(night.map(mark => mark.polygons.map(polygon => polygon.color)))
      .not.toEqual(day.map(mark => mark.polygons.map(polygon => polygon.color)))
  })

  it.each([
    ['cones', [-1, 1]],
    ['cones-left', [-1]],
    ['cones-right', [1]],
  ] as const)('extracts %s at native stamp origins and omits its baked marks', (decoration, sides) => {
    const points: readonly TrackPoint[] = [
      { ...straight(0), decoration }, straight(600), straight(1_200),
    ]
    const placed: { position: Vector2; rotation: number }[] = []
    const marks = buildRoadDecorations(geometry, points, false, (position, rotation) => {
      placed.push({ position, rotation })
    })
    const baked = buildRoadDecorations(geometry, points, false)
    expect(placed).toHaveLength(baked.length * sides.length)
    expect(placed.length).toBeGreaterThan(0)
    for (const [index, { position, rotation }] of placed.entries()) {
      const mark = requireFixture(baked[Math.floor(index / sides.length)])
      expect(mark.polygons.some(polygon => containsPoint(polygon.points, position))).toBe(true)
      expect(position.y).toBe(requireFixture(sides[index % sides.length]) * CONE_STAMP_OFFSET)
      expect(rotation).toBeCloseTo(Math.PI / 2)
    }
    expect(marks).toEqual([])
  })

  it('keeps other decoration marks when cone extraction is enabled', () => {
    const points: readonly TrackPoint[] = [
      { ...straight(0), decoration: 'arrows' }, straight(600), straight(1_200),
    ]
    const marks = buildRoadDecorations(geometry, points, false, () => {})
    expect(marks.length).toBeGreaterThan(0)
  })

  it('rotates extracted cones with the reversed driving direction', () => {
    const points: readonly TrackPoint[] = [
      { ...straight(0), decoration: 'cones-left' }, straight(600),
      { ...straight(600), y: 300 }, { ...straight(0), y: 300 }, straight(0),
    ]
    const reversed = buildTrackGeometry({
      points, terrain: EMPTY_TERRAIN, start: { ratio: 0, reversed: true },
    })
    const placed: { position: Vector2; rotation: number }[] = []
    buildRoadDecorations(reversed, points, false, (position, rotation) => placed.push({ position, rotation }))
    const forward = buildTrackGeometry({ points, terrain: EMPTY_TERRAIN })
    const otherSide: { position: Vector2; rotation: number }[] = []
    buildRoadDecorations(forward, points.map(point => point.decoration
      ? { ...point, decoration: 'cones-right' } : point), false,
    (position, rotation) => otherSide.push({ position, rotation }))

    expect(placed.length).toBeGreaterThan(0)
    expect(placed).toEqual(otherSide.map(({ position, rotation }) => ({ position, rotation: rotation + Math.PI })))
  })

  it.each([
    ['cones-left', -1],
    ['cones-right', 1],
  ] as const)('puts %s on the driver side when the circuit is reversed', (decoration, side) => {
    const points: readonly TrackPoint[] = [
      { ...straight(0), decoration },
      straight(600),
      { ...straight(600), y: 300 },
      { ...straight(0), y: 300 },
      straight(0),
    ]
    const track = { points, terrain: EMPTY_TERRAIN }
    const forward = buildTrackGeometry({ ...track, start: { ratio: 0, reversed: false } })
    const reversed = buildTrackGeometry({ ...track, start: { ratio: 0, reversed: true } })
    expect(forward.path.closed).toBe(true)

    const paintedSide = (marks: readonly DecorationMark[], direction: number) => {
      // Interior samples here have a horizontal tangent and a vertical normal.
      const interior = vertices(marks).filter(({ x }) => x > 200 && x < 400)
      expect(interior.length).toBeGreaterThan(0)
      expect(interior.every(({ y }) => y * direction * side > 0)).toBe(true)
    }
    paintedSide(buildRoadDecorations(forward, points, false), 1)
    paintedSide(buildRoadDecorations(reversed, points, false), -1)
  })

  it.each(['overpass', 'jump'] as const)('leaves %s sections free from paint and lane overrides', structure => {
    const flat: TrackPoint = { ...straight(600), decoration: 'crosswalk' }
    const points: readonly TrackPoint[] = [
      { ...straight(0), structure, decoration: 'highway' }, flat, straight(1_200),
    ]
    const elevated = openGeometry(points)
    const first = requireFixture(elevated.path.points[0])
    expect(first.structure).toBe(structure)
    expect(roadDecorationReplacesStripe(first, points)).toBe(false)
    const marks = buildRoadDecorations(elevated, points, false)

    expect(marks.length).toBeGreaterThan(0)
    expect(marks).toEqual(buildRoadDecorations(elevated, [{ ...straight(0), structure }, flat, straight(1_200)], false))
  })

  it('does not give an open-route finish point an outgoing decoration', () => {
    const points: readonly TrackPoint[] = [
      straight(0), straight(600), { ...straight(1_200), decoration: 'curbs' },
    ]
    expect(geometry.path.closed).toBe(false)
    expect(buildRoadDecorations(geometry, points, false)).toEqual([])
  })

  it('carries a continuous stripe to the finish without wrapping to the start', () => {
    const points: readonly TrackPoint[] = [
      straight(0), { ...straight(600), decoration: 'highway' }, straight(1_200),
    ]
    const allVertices = vertices(buildRoadDecorations(geometry, points, false))
    expect(allVertices.length).toBeGreaterThan(0)
    expect(Math.max(...allVertices.map(({ x }) => x))).toBeCloseTo(1_200)
    expect(Math.min(...allVertices.map(({ x }) => x))).toBeGreaterThanOrEqual(600)
  })

  it('keeps marking polygons away from an at-grade junction while painting its approaches', () => {
    const points: readonly TrackPoint[] = [
      { ...straight(-300), y: -250, decoration: 'highway' },
      { ...straight(300), y: 250 },
      { ...straight(-300), y: 250, decoration: 'highway' },
      { ...straight(300), y: -250 },
    ]
    const crossingGeometry = openGeometry(points)
    const crossing = requireFixture(crossingGeometry.crossings[0])
    expect(crossing.upperSegment).toBeNull()

    const paint = vertices(buildRoadDecorations(crossingGeometry, points, false))
    expect(paint.some(({ x }) => x < -200)).toBe(true)
    expect(paint.some(({ x }) => x > 200)).toBe(true)
    expect(paint.some(point => containsPoint(crossing.polygon, point))).toBe(false)
  })
})
