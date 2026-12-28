import { describe, expect, it } from 'vitest'
import { ROAD_GEOMETRY } from '@/domain/config'
import type { TrackPoint } from '@/domain/model'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { junctionMarkingMask } from '@/presentation/crossingPresentation'
import { circuitEdgeStrips, usesCircuitEdgePaint } from '@/presentation/environments/circuitEdgePaint'
import { buildRoadRibbonQuads } from '@/presentation/environments/roadRibbonQuads'
import { requireFixture } from '../fixtures/requireFixture'
import { splitStage } from '../fixtures/splitStage'

const points: readonly TrackPoint[] = [
  { x: -400, y: -400, surface: 'street' },
  { x: 400, y: 400, surface: 'street' },
  { x: -400, y: 400, surface: 'street' },
  { x: 400, y: -400, surface: 'street' },
]

function circuit(trackPoints = points) {
  const closed = [...trackPoints, requireFixture(trackPoints[0])]
  const { path, ribbon } = buildTrackGeometry({ points: closed, routeKind: 'circuit', terrain: EMPTY_TERRAIN })
  return { path, quads: buildRoadRibbonQuads(path, ribbon) }
}

describe('circuit edge paint', () => {
  it('reuses pavement cross sections at corners and the closed seam', () => {
    const { path, quads } = circuit([0, 3, 1, 2].map(index => requireFixture(points[index])))
    const strips = circuitEdgeStrips(path)
    const first = requireFixture(quads[0]), last = requireFixture(quads.at(-1))
    for (const side of [0, 1] as const) {
      const [a, , , d] = requireFixture(strips(first)[side])
      const [, b, c] = requireFixture(strips(last)[side])
      expect(a).toEqual(b)
      expect(d).toEqual(c)
      expect(Math.hypot(a.x - first.from.x, a.y - first.from.y)).toBeLessThan(ROAD_GEOMETRY.surfaceWidth / 2)
    }
  })

  it('clears at-grade crossings and stops on non-paved or raised sections', () => {
    const { path, quads } = circuit()
    const blocked = junctionMarkingMask(path)
    const strips = circuitEdgeStrips(path)
    const crossing = requireFixture(path.crossings.find(item => item.upperSegment === null))
    expect(blocked(crossing.position, crossing.position, 0)).toBe(true)
    const paint = quads.flatMap(strips)
    expect(paint.length).toBeGreaterThan(0)
    expect(paint.length).toBeLessThan(quads.length * 2)
    for (const [a, b, c, d] of paint) {
      expect(blocked(a, b, 0)).toBe(false)
      expect(blocked(d, c, 0)).toBe(false)
    }
    const normal = requireFixture(quads.find(quad => strips(quad).length === 2))
    expect(strips({ ...normal, from: { ...normal.from, surface: 'dirt' } })).toHaveLength(0)
    expect(strips({ ...normal, to: { ...normal.to, structure: 'overpass' } })).toHaveLength(0)
  })

  it('selects the paved marking style solely by environment', () => {
    expect(usesCircuitEdgePaint('grass')).toBe(true)
    expect(usesCircuitEdgePaint('desert')).toBe(true)
    expect(usesCircuitEdgePaint('cityscape')).toBe(false)
    expect(usesCircuitEdgePaint('kids-room')).toBe(false)
  })

  it('leaves split mouths clear but paints both routes away from the junctions', () => {
    const { path, ribbon } = buildTrackGeometry(splitStage())
    const arm = requireFixture(path.splits?.[0])
    const quads = buildRoadRibbonQuads(path, ribbon)
    const strips = circuitEdgeStrips(path)
    const at = (point: typeof path.points[number]) => requireFixture(quads.find(quad => quad.from === point))
    expect(strips(at(requireFixture(path.points[arm.entryIndex])))).toHaveLength(0)
    expect(strips(at(requireFixture(path.points[arm.exitIndex])))).toHaveLength(0)
    expect(strips(at(requireFixture(arm.path.points[0])))).toHaveLength(0)
    expect(strips(at(requireFixture(arm.path.points.at(-2))))).toHaveLength(0)
    expect(strips(at(requireFixture(path.points[0])))).toHaveLength(2)
    expect(strips(at(requireFixture(arm.path.points[Math.floor(arm.path.points.length / 2)])))).toHaveLength(2)
  })
})
