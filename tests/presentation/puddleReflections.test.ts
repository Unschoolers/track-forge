import { describe, expect, it } from 'vitest'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { lampMirrorSegment, planPuddleReflections, type ReflectionSource } from '@/presentation/puddleReflections'

const road = buildTrackGeometry({
  routeKind: 'point-to-point',
  terrain: { cellSize: 32, cells: [] },
  points: [{ x: 0, y: 0, surface: 'street' }, { x: 600, y: 0, surface: 'street' }],
})

it('projects a recognizable pole from the roadside into asphalt on both sides', () => {
  for (const side of [-1, 1]) {
    const { base, tip } = lampMirrorSegment({ x: 100, y: 54.5 * side }, { x: 100, y: 8 * side }, 18)
    expect(base).toEqual({ x: 100, y: 36 * side })
    expect(tip.x).toBe(100)
    expect(tip.y).toBeCloseTo(5.4 * side)
  }
})
const source: ReflectionSource = { x: 300, y: 80, kind: 'tree-autumn', size: 124, rotation: .4 }

describe('puddle reflection projection', () => {
  it('mirrors the actual authored sprite across the roadside and compresses only its perpendicular axis', () => {
    const [reflected] = planPuddleReflections(road.ribbon, [source])
    expect(reflected?.source).toBe(source)
    expect(reflected?.center.x).toBeCloseTo(300)
    expect(reflected?.center.y).toBeCloseTo(36 - .65 * 44)
    expect(reflected?.matrix[0]).toBeCloseTo(1)
    expect(reflected?.matrix[3]).toBeCloseTo(-.65)
    expect(reflected?.matrix[1]).toBeCloseTo(0)
  })

  it('mirrors scenery on either side and rejects distant or on-road objects', () => {
    const [left, right] = planPuddleReflections(road.ribbon, [
      source, { ...source, y: -80 }, { ...source, y: 10 }, { ...source, y: 900 },
    ])
    expect(left?.center.y).toBeCloseTo(7.4)
    expect(right?.center.y).toBeCloseTo(-7.4)
    expect(planPuddleReflections(road.ribbon, [{ ...source, y: 10 }, { ...source, y: 900 }])).toEqual([])
  })

  it.each([-1, 1])('keeps a full-size resort reflection on its side of the asphalt (%i)', side => {
    const casino = { x: 300, y: side * 182, kind: 'desert-strip', feature: 'casino', size: 176, angle: 0, variant: 4, phase: 0 } as const
    const rear = { ...casino, y: side * 360 }
    const reflections = planPuddleReflections(road.ribbon, [casino, rear])
    expect(reflections).toHaveLength(1)
    const [mirror] = reflections
    expect(mirror?.source).toBe(casino)
    if (!mirror) throw new Error('No reflection')
    expect(mirror.center.y * side).toBeGreaterThan(0)
    expect(mirror.center.y * side).toBeLessThan(36)
    expect(mirror.matrix[0]).toBeCloseTo(1)
    expect(mirror.matrix[3]).toBeLessThan(0)
  })

  it('includes even the narrowest art desk at the front of a large Kids’ Room lot', () => {
    const pad = { x: 300, y: 246, kind: 'kids-crafts', feature: 'art-pad', size: 198, angle: 0, variant: 1, phase: 0 } as const
    expect(planPuddleReflections(road.ribbon, [pad])).toHaveLength(1)
  })

  it('does not project scenery onto dirt or bridge surfaces', () => {
    expect(planPuddleReflections(road.ribbon.map(sample => ({ ...sample, surface: 'dirt' })), [source])).toEqual([])
    expect(planPuddleReflections(road.ribbon.map(sample => ({ ...sample, center: { ...sample.center, structure: 'overpass' } })), [source])).toEqual([])
  })
})
