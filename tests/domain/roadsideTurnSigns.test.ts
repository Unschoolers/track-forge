import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it } from 'vitest'
import type { RoadPath, RoadPathPoint } from '@/domain/track/pathBuilder'
import { buildRoadsideTurnSigns, TURN_SIGN_RADIUS } from '@/domain/track/roadsideTurnSigns'
import { ROAD_GEOMETRY } from '@/domain/config'

function pathFrom(
	points: readonly { readonly x: number; readonly y: number }[],
	closed = false,
): RoadPath {
	const samples: RoadPathPoint[] = points.map((point, index) => ({
		...point,
		surface: 'street',
		distance: index * 6,
		segment: index,
		sectionId: `section-${index}`,
		structure: 'surface',
	}))
	return {
		points: samples,
		totalLength: samples.length * 6,
		closed,
		crossings: [],
		terrainSurface: {
			contours: [],
			heightSampleAt: () => ({ height: 0, gradient: { x: 0, y: 0 } }),
			heightAt: () => 0,
			materialAt: () => 'grass',
			gradeAt: () => 0,
		},
		roadSurface: {
			jumpLips: [],
			atSegmentEnd: () => ({
				terrainHeight: 0, structureHeight: 0, height: 0, grade: 0,
				material: 'grass', structureRunId: null,
			}),
			at: () => ({
				terrainHeight: 0,
				structureHeight: 0,
				height: 0,
				grade: 0,
				material: 'grass',
				structureRunId: null,
			}),
			gradeAt: () => 0,
		},
	}
}

function rightTurn(): RoadPath {
  return pathFrom([
    ...Array.from({ length: 41 }, (_, i) => ({ x: i * 6, y: 0 })),
    ...Array.from({ length: 40 }, (_, i) => ({ x: 240, y: (i + 1) * 6 })),
  ])
}

describe('roadside turn signs', () => {
  it('places one large sign before a right corner outside the entire road', () => {
    const path = rightTurn()
    const signs = buildRoadsideTurnSigns(path, false)
    expect(signs).toHaveLength(1)
    const sign = requireFixture(signs[0])
    expect(sign.kind).toBe('corner')
    expect(sign.direction).toBe('right')
    expect(sign.position.x).toBeLessThan(200)
    expect(sign.position.y).toBeLessThan(0)
    for (const point of path.points) {
      expect(Math.hypot(point.x - sign.position.x, point.y - sign.position.y))
        .toBeGreaterThanOrEqual(ROAD_GEOMETRY.edgeWidth / 2 + TURN_SIGN_RADIUS)
    }
  })

  it('recomputes both the approach and arrow when driving in reverse', () => {
    const signs = buildRoadsideTurnSigns(rightTurn(), true)
    expect(signs).toHaveLength(1)
    expect(signs[0]).toMatchObject({ direction: 'left', kind: 'corner' })
    expect(requireFixture(signs[0]).position.y).toBeGreaterThan(40)
    expect(requireFixture(signs[0]).tangent.y).toBeCloseTo(-1)
  })

  it('mirrors a left turn and tries the opposite verge if needed', () => {
    const left = pathFrom(rightTurn().points.map(point => ({ x: point.x, y: -point.y })))
    expect(buildRoadsideTurnSigns(left, false)[0]?.direction).toBe('left')
    const signs = buildRoadsideTurnSigns(rightTurn(), false, position => position.y < 0)
    expect(signs).toHaveLength(1)
    expect(requireFixture(signs[0]).position.y).toBeGreaterThan(0)
  })

  it('tries a wider outside verge when both near verges are obstructed', () => {
    const path = rightTurn()
    const near = requireFixture(buildRoadsideTurnSigns(path, false)[0])
    const farther = requireFixture(buildRoadsideTurnSigns(path, false, position => Math.abs(position.y) <= Math.abs(near.position.y))[0])
    expect(farther.position.x).toBe(near.position.x)
    expect(farther.position.y).toBeLessThan(near.position.y)
    expect(farther.direction).toBe(near.direction)
  })

  it('omits signs when all verges are blocked, flooded or elevated', () => {
    const path = rightTurn()
    expect(buildRoadsideTurnSigns(path, false, () => true)).toEqual([])
    const wet: RoadPath = { ...path, terrainSurface: { ...path.terrainSurface, materialAt: () => 'water' } }
    expect(buildRoadsideTurnSigns(wet, false)).toEqual([])
    const hill: RoadPath = { ...path, terrainSurface: { ...path.terrainSurface, heightAt: () => 10 } }
    expect(buildRoadsideTurnSigns(hill, false)).toEqual([])
  })

  it('does not mark straight or small alternating heading noise', () => {
    const straight = pathFrom(Array.from({ length: 100 }, (_, i) => ({ x: i * 6, y: 0 })))
    const noisy = pathFrom(Array.from({ length: 100 }, (_, i) => ({ x: i * 6, y: i % 2 ? 0.5 : -0.5 })))
    expect(buildRoadsideTurnSigns(straight, false)).toEqual([])
    expect(buildRoadsideTurnSigns(noisy, false)).toEqual([])
    expect(buildRoadsideTurnSigns(pathFrom([]), false)).toEqual([])
  })

  it('handles a circuit bend across the seam once', () => {
    const path = pathFrom([
      ...Array.from({ length: 50 }, (_, i) => ({ x: i * 6, y: 0 })),
      ...Array.from({ length: 50 }, (_, i) => ({ x: 300, y: i * 6 })),
      ...Array.from({ length: 50 }, (_, i) => ({ x: 300 - i * 6, y: 300 })),
      ...Array.from({ length: 50 }, (_, i) => ({ x: 0, y: 300 - i * 6 })),
    ], true)
    const signs = buildRoadsideTurnSigns(path, false)
    expect(signs).toHaveLength(4)
    expect(signs.every(sign => sign.direction === 'right')).toBe(true)
  })
})
