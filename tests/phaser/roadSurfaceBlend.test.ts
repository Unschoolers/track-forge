import { describe, expect, it } from 'vitest'
import type { SurfaceId } from '@/domain/model'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildRoadPath, type RoadPath } from '@/domain/track/pathBuilder'
import { roadSurfaceBlends, roadSurfaceBlendWeight } from '@/presentation/environments/roadSurfaceBlend'

const empty = buildRoadPath([], EMPTY_TERRAIN)

function sampledRoad(samples: readonly (readonly [number, SurfaceId])[], closedLength?: number): RoadPath {
  return {
    ...empty,
    points: samples.map(([distance, surface], index) => ({
      x: distance, y: 0, distance, surface, segment: index, sectionId: `sample-${index}`, structure: 'surface',
    })),
    totalLength: closedLength ?? samples.at(-1)?.[0] ?? 0,
    closed: closedLength !== undefined,
  }
}

describe('road surface blends', () => {
  it('plans by world distance and includes quads with only part of the blend interval', () => {
    const path = sampledRoad([
      [0, 'street'], [30, 'street'], [49, 'street'], [61, 'street'], [70, 'dirt'],
      [77, 'dirt'], [88, 'dirt'], [103, 'dirt'], [120, 'ice'],
    ])
    const blends = roadSurfaceBlends(path)
    expect([...blends]).toEqual(
      [-40, -21, -9, 0, 7, 18].map((offset, index) => [index + 1, { before: 'street', after: 'dirt', offset, radius: 26 }]),
    )
    expect(roadSurfaceBlends(path)).toBe(blends)
    expect(roadSurfaceBlends({ ...path })).not.toBe(blends)
  })

  it('uses the final drivable surface before the loop seam and wraps the signed distance', () => {
    const path = sampledRoad([
      [0, 'dirt'], [10, 'dirt'], [30, 'dirt'], [55, 'street'], [90, 'street'], [120, 'street'],
    ], 135)
    const blends = roadSurfaceBlends(path)
    expect(blends.get(4)).toEqual({ before: 'street', after: 'dirt', offset: -45, radius: 26 })
    expect(blends.get(5)).toEqual({ before: 'street', after: 'dirt', offset: -15, radius: 26 })
    expect(blends.get(0)).toEqual({ before: 'street', after: 'dirt', offset: 0, radius: 26 })
    expect(blends.get(1)).toEqual({ before: 'street', after: 'dirt', offset: 10, radius: 26 })
    expect(blends.get(3)).toEqual({ before: 'dirt', after: 'street', offset: 0, radius: 26 })
  })

  it('keeps nearby transitions disjoint and leaves pure material within a single-segment run', () => {
    const path = sampledRoad([[0, 'street'], [47, 'street'], [50, 'dirt'], [56, 'ice'], [60, 'ice'], [100, 'ice']])
    const blends = roadSurfaceBlends(path)
    expect([...blends]).toEqual([
      [1, { before: 'street', after: 'dirt', offset: -3, radius: 3 }],
      [2, { before: 'street', after: 'dirt', offset: 0, radius: 3 }],
      [3, { before: 'dirt', after: 'ice', offset: 0, radius: 3 }],
    ])
  })

  it('picks the join nearer the quad midpoint when both bounds fall in a single quad', () => {
    const path = sampledRoad([[0, 'street'], [40, 'dirt'], [44, 'dirt'], [55, 'dirt'], [56, 'ice'], [100, 'ice']])
    const blends = roadSurfaceBlends(path)
    expect(blends.get(1)).toEqual({ before: 'street', after: 'dirt', offset: 0, radius: 8 })
    expect(blends.get(2)).toEqual({ before: 'dirt', after: 'ice', offset: -12, radius: 8 })
    expect(blends.get(3)).toEqual({ before: 'dirt', after: 'ice', offset: -1, radius: 8 })
  })

  it('constrains an open join at the endpoint without using the terminal label or wrapping', () => {
    const path = sampledRoad([[0, 'street'], [6, 'street'], [12, 'dirt'], [28, 'dirt'], [48, 'ice']])
    const blends = roadSurfaceBlends(path)
    expect([...blends]).toEqual([
      [0, { before: 'street', after: 'dirt', offset: -12, radius: 12 }],
      [1, { before: 'street', after: 'dirt', offset: -6, radius: 12 }],
      [2, { before: 'street', after: 'dirt', offset: 0, radius: 12 }],
    ])
  })

  it('ignores empty, zero-length, and same-material sections', () => {
    const path = sampledRoad([[0, 'dirt'], [12, 'ice'], [12, 'dirt'], [25, 'dirt'], [35, 'ice']])
    expect(roadSurfaceBlends(path).size).toBe(0)
    expect(roadSurfaceBlends(empty).size).toBe(0)
    const transition = sampledRoad([[0, 'street'], [25, 'ice'], [25, 'dirt'], [55, 'dirt']])
    expect([...roadSurfaceBlends(transition)]).toEqual([
      [0, { before: 'street', after: 'dirt', offset: -25, radius: 25 }],
      [2, { before: 'street', after: 'dirt', offset: 0, radius: 25 }],
    ])
  })

  it('plans each split arm independently from its parent path', () => {
    const arm = sampledRoad([[0, 'dirt'], [35, 'ice'], [70, 'ice']])
    const path = {
      ...sampledRoad([[0, 'street'], [35, 'street'], [70, 'street']]),
      splits: [{ id: 'branch', entryIndex: 0, exitIndex: 1, path: arm }],
    }
    expect(roadSurfaceBlends(path).size).toBe(0)
    expect([...roadSurfaceBlends(arm)]).toEqual([
      [0, { before: 'dirt', after: 'ice', offset: -35, radius: 26 }],
      [1, { before: 'dirt', after: 'ice', offset: 0, radius: 26 }],
    ])
  })

  it('returns a clamped smoothstep weight from the signed offset of a segment', () => {
    const blend = { before: 'street', after: 'dirt', offset: -39, radius: 26 } as const
    expect(roadSurfaceBlendWeight(blend, 0)).toBe(0)
    expect(roadSurfaceBlendWeight(blend, 26)).toBe(0.15625)
    expect(roadSurfaceBlendWeight(blend, 39)).toBe(0.5)
    expect(roadSurfaceBlendWeight(blend, 52)).toBe(0.84375)
    expect(roadSurfaceBlendWeight(blend, 70)).toBe(1)
  })
})
