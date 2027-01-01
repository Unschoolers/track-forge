import { expect, it, vi } from 'vitest'
import type { Vector2 } from '@/domain/model'
import { createDriftCourse, DRIFT_HALF_WIDTH } from '@/domain/race/driftCourse'
import { road, street } from '@/domain/race/driftLayouts'
import { CONE, lot } from '@/presentation/driftLot'

it('registers the two Drift edges once without baking a second copy of each cone', () => {
  const path = road({ routeKind: 'point-to-point', points: street([{ x: 0, y: 0 }, { x: 900, y: 0 }]),
    laps: 1, seconds: 60 })
  const placed: Vector2[] = []
  vi.stubGlobal('Path2D', class { lineTo = vi.fn() })
  try {
    lot(path, createDriftCourse(path, 1), undefined, point => placed.push(point))
  } finally {
    vi.unstubAllGlobals()
  }

  const perEdge = Math.ceil(path.points.length / CONE.stride)
  expect(placed).toHaveLength(perEdge * 2)
  expect(placed[0]).toEqual({ x: 0, y: -DRIFT_HALF_WIDTH })
  expect(placed[perEdge]).toEqual({ x: 0, y: DRIFT_HALF_WIDTH })
})
