import { describe, expect, it } from 'vitest'
import { circuit, overlaps, road, sprint, street, type Layout } from '@/domain/race/driftLayouts'
import { DRIFT_HALF_WIDTH } from '@/domain/race/driftCourse'
import type { RoadPath } from '@/domain/track/pathBuilder'

function originalOverlaps(path: RoadPath): boolean {
  const width = 2 * DRIFT_HALF_WIDTH
  return path.points.some((a, i) => path.points.some((b, j) => {
    if (j <= i) return false
    const along = b.distance - a.distance
    const separation = path.closed ? Math.min(along, path.totalLength - along) : along
    return separation > width * Math.PI * 0.5 && Math.hypot(a.x - b.x, a.y - b.y) < width
  }))
}

function rotated(layout: Layout, offset: number): Layout {
  const points = layout.points
  return { ...layout, points: [...points.slice(offset), ...points.slice(0, offset)] }
}

function generated(seed: number, crossing: boolean): Layout {
  let state = seed
  const random = () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 0x1_0000_0000
  }
  const points = Array.from({ length: 12 }, (_, index) => {
    const x = crossing ? (index % 2 ? 850 : 500) : 170 + random() * 1250
    const y = crossing ? 180 + index * 48 : 140 + random() * 800
    return { x, y, surface: 'street' as const, curve: 'smooth' as const, tension: 0.5 }
  })
  return { routeKind: 'point-to-point', points, laps: 1, seconds: 30 }
}

describe('drift overlap spatial query', () => {
  it.each([sprint, circuit, rotated(sprint, 4), rotated(circuit, 7)])('matches the pairwise oracle for $routeKind layouts', layout => {
    const path = road(layout)
    expect(overlaps(path)).toBe(originalOverlaps(path))
  })

  it.each([
    generated(1, false), generated(9, false), generated(21, false), generated(1, true), generated(11, true),
  ])('matches the pairwise oracle for deterministic generated geometry', layout => {
    const path = road(layout)
    expect(overlaps(path)).toBe(originalOverlaps(path))
  })

  it('matches the pairwise oracle for parallel lanes and a crossing route', () => {
    const layouts = [
      { ...generated(2, false), points: [
        { x: 150, y: 250, surface: 'street' as const }, { x: 700, y: 250, surface: 'street' as const },
        { x: 700, y: 290, surface: 'street' as const }, { x: 150, y: 290, surface: 'street' as const },
      ] },
      { ...generated(3, false), points: [
        { x: 150, y: 200, surface: 'street' as const }, { x: 1400, y: 900, surface: 'street' as const },
        { x: 150, y: 900, surface: 'street' as const }, { x: 1400, y: 200, surface: 'street' as const },
      ] },
    ]
    for (const layout of layouts) expect(overlaps(road(layout))).toBe(originalOverlaps(road(layout)))
  })

  it('bounds crossing work when building a densely retraced sampled road', () => {
    const points = street(Array.from({ length: 90 }, (_, index) => ({ x: index % 2 ? 1000 : 0, y: 0 })))
    expect(() => road({ ...sprint, points })).toThrow('Drift sections overlap')
  })
})
