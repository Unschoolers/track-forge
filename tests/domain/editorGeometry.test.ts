import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it } from 'vitest'
import {
  appendDrawPoint,
  circuitWithinSnapRange,
  expandAroundBoundsCenter,
  finalizeDrawGesture,
  nearestControlPoint,
  nearestSegmentIndex,
  nearestTree,
  planPointInsertion,
  normalizeClosedLoop,
  surfaceForIndex,
} from '@/domain/editor/editorGeometry'
import type { TrackPoint } from '@/domain/model'

const segment = [
  { x: 0, y: 0, surface: 'street' as const, id: 'start' },
  { x: 100, y: 0, surface: 'street' as const, id: 'end' },
]

it('keeps the finish target available before a circuit has enough points to snap', () => {
  const corners = [[0, 0], [240, 0], [240, 240], [0, 240], [0, 40]] as const
  const controls = corners.map(([x, y]) => ({ x, y, surface: 'street' as const }))
  expect(circuitWithinSnapRange(controls)).toBe(false)
  expect(circuitWithinSnapRange(finalizeDrawGesture(controls, 0, 1))).toBe(true)
})

describe('editor geometry', () => {
  it('simplifies a noisy straight gesture and normalizes long spacing', () => {
    const noisy: readonly TrackPoint[] = Array.from(
      { length: 40 },
      (_, index) => ({
        x: index * 10,
        y: Math.sin(index * 1.7) * 2.4,
        surface: 'street' as const,
      }),
    )

    const finalized = finalizeDrawGesture(noisy, 0, 1)

    expect(finalized.length).toBeGreaterThanOrEqual(4)
    expect(finalized.length).toBeLessThanOrEqual(5)
    expect(finalized[0]).toEqual(noisy[0])
    expect(finalized.at(-1)).toEqual(noisy.at(-1))
    for (let index = 1; index < finalized.length; index += 1) {
      const previous = finalized[index - 1]
      const current = finalized[index]
      expect(Math.hypot(
        (current?.x ?? 0) - (previous?.x ?? 0),
        (current?.y ?? 0) - (previous?.y ?? 0),
      )).toBeLessThanOrEqual(121)
    }
  })

  it('preserves a deliberate corner while removing pointer noise', () => {
    const corner: readonly TrackPoint[] = [
      ...Array.from({ length: 11 }, (_, index) => ({
        x: index * 10,
        y: Math.sin(index) * 1.5,
        surface: 'street' as const,
      })),
      ...Array.from({ length: 10 }, (_, index) => ({
        x: 100 + Math.sin(index) * 1.5,
        y: (index + 1) * 10,
        surface: 'street' as const,
      })),
    ]

    const finalized = finalizeDrawGesture(corner, 0, 1)

    expect(finalized.some(
      (point) => Math.abs(point.x - 100) < 5 && Math.abs(point.y) < 5,
    )).toBe(true)
    expect(finalized.length).toBeLessThan(8)
  })

  it('coalesces a mostly straight drag but preserves a deliberate turn', () => {
    let points: readonly TrackPoint[] = [
      { x: 0, y: 0, surface: 'street' },
      { x: 40, y: 1, surface: 'street' },
    ]
    points = appendDrawPoint(
      points,
      { x: 85, y: 2 },
      'street',
      1,
    )
    expect(points).toHaveLength(2)
    expect(points[1]).toMatchObject({ x: 85, y: 2 })

    points = appendDrawPoint(
      points,
      { x: 90, y: 45 },
      'street',
      1,
    )
    expect(points).toHaveLength(3)
  })

  it('alternates mixed surfaces deterministically', () => {
    expect(
      Array.from({ length: 7 }, (_, index) =>
        surfaceForIndex('mixed', index),
      ),
    ).toEqual([
      'street',
      'dirt',
      'ice',
      'street',
      'dirt',
      'ice',
      'street',
    ])
  })

  it('finds control points, segments, and trees using zoom-aware radii', () => {
    const points: readonly TrackPoint[] = [
      { x: 0, y: 0, surface: 'street' },
      { x: 100, y: 0, surface: 'dirt' },
      { x: 100, y: 100, surface: 'ice' },
    ]
    const trees = [{ x: 40, y: 40 }]

    expect(nearestControlPoint(points, { x: 8, y: 3 }, 1)).toBe(0)
    expect(nearestControlPoint(points, { x: 35, y: 0 }, 1)).toBe(0)
    expect(nearestControlPoint(points, { x: 45, y: 0 }, 1)).toBe(-1)
    expect(nearestSegmentIndex(points, { x: 55, y: 5 }, 1)).toBe(0)
    expect(nearestTree(trees, { x: 42, y: 44 }, 1)).toBe(0)
    expect(nearestControlPoint(points, { x: 40, y: 40 }, 2)).toBe(-1)
  })

  it('rejects non-finite pointer coordinates rather than adding invisible corrupt points', () => {
    for (const x of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(planPointInsertion(segment, 0, { x, y: 0 })).toBeNull()
      expect(planPointInsertion(segment, 0, { x: 10, y: x })).toBeNull()
    }
  })

  it('rejects arithmetic overflow even when all six input coordinates are finite', () => {
    const extreme = [
      { ...requireFixture(segment[0]), x: -1e308 },
      { ...requireFixture(segment[1]), x: -1e308, y: 100 },
    ]
    // Subtracting opposite finite extremes produces Infinity; multiplying
    // that by a zero-width x-axis produces NaN (Infinity * 0).
    expect(planPointInsertion(extreme, 0, { x: 1e308, y: 50 })).toBeNull()
  })

  it('projects a new handle onto a segment and inherits its road properties without reusing IDs', () => {
    const points: readonly TrackPoint[] = [
      { id: 'a', x: 0, y: 0, surface: 'dirt', structure: 'overpass', decoration: 'crosswalk', curve: 'corner' },
      { id: 'b', x: 200, y: 0, surface: 'street' },
    ]
    expect(planPointInsertion(points, 0, { x: 65, y: 18 })).toEqual({
      index: 1,
      point: { x: 65, y: 0, surface: 'dirt', structure: 'overpass', decoration: 'crosswalk', curve: 'smooth', tension: 0.5 },
    })
    expect(planPointInsertion(points, 0, { x: 0, y: 0 })?.point.x).toBe(20)
    expect(planPointInsertion(points, 0, { x: 200, y: 0 })?.point.x).toBe(180)
    expect(planPointInsertion(points, 1, { x: 65, y: 0 })).toBeNull()
    expect(planPointInsertion(points, -1, { x: 65, y: 0 })).toBeNull()
    expect(planPointInsertion(segment, 0, { x: -1_000, y: 100 })?.point.x).toBeCloseTo(10)
    expect(planPointInsertion(segment, 0, { x: 1_000, y: 100 })?.point.x).toBeCloseTo(90)
    expect(planPointInsertion(segment, 0, { x: 50, y: 100 })).toMatchObject({
      index: 1, point: { x: 50, y: 0, surface: 'street', tension: 0.5 },
    })
    expect(segment[0]?.id).toBe('start')
    expect(segment[1]?.id).toBe('end')
    expect(planPointInsertion([requireFixture(points[0]), requireFixture(points[0])], 0, { x: 0, y: 0 })).toBeNull()
    expect(planPointInsertion([requireFixture(segment[0]), { ...requireFixture(segment[0]), id: 'duplicate' }], 0, { x: 10, y: 0 })).toBeNull()
  })

  it('snaps a closed loop and expands content around its bounds center', () => {
    const points: readonly TrackPoint[] = Array.from(
      { length: 9 },
      (_, index) => ({
        x: index === 8 ? 5 : index * 20,
        y: index === 8 ? 3 : index % 2 === 0 ? 0 : 100,
        surface: 'street' as const,
      }),
    )
    const closed = normalizeClosedLoop(points)
    expect(closed.at(-1)).toMatchObject({ x: 0, y: 0 })

    const expanded = expandAroundBoundsCenter(
      [
        { x: 0, y: 0, surface: 'street' },
        { x: 100, y: 100, surface: 'street' },
      ],
      [{ x: 50, y: 150 }],
      2,
    )
    expect(expanded.points).toEqual([
      { x: -50, y: -75, surface: 'street' },
      { x: 150, y: 125, surface: 'street' },
    ])
    expect(expanded.trees).toEqual([{ x: 50, y: 225 }])
  })
})
