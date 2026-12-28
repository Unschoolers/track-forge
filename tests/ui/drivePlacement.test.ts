// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { driveTarget } from '@/ui/editor/drivePlacement'

it('maps a panned, zoomed pointer to the centerline and cancels a miss or a drop too near the finish', () => {
  const geometry = buildTrackGeometry({ routeKind: 'point-to-point', terrain: EMPTY_TERRAIN,
    points: [{ x: -500, y: -50, surface: 'dirt' }, { x: 500, y: -50, surface: 'dirt' }] })
  const camera = { x: 90, y: -130, zoom: .5 }
  const target = driveTarget(geometry, camera, { x: -100, y: 45 })
  expect(target?.angle).toBeCloseTo(0)
  expect(target?.y).toBeCloseTo(-50)
  expect(target && Math.abs(target.x + 110)).toBeLessThan(5)
  expect(driveTarget(geometry, camera, { x: -100, y: -35 })).toBeNull()
  expect(driveTarget(geometry, camera, { x: 190, y: 40 })).toBeNull()
})
