import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it } from 'vitest'
import { createRace } from '@/domain/race/raceFactory'
import { buildRaceCameraHints, findNearestSafeTrackIndex, getVehicleStepContext, resetVehicleToTrack } from '@/domain/race/trackContext'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { stepAiVehicle } from '@/domain/race/ai/aiDriver'
import { createAiDriverState } from '@/domain/race/ai/aiState'
import { getTrafficState } from '@/domain/race/ai/traffic'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'

const path = buildRoadPath([
  { id: 'a', x: 0, y: 0, surface: 'street' },
  { id: 'b', x: 400, y: 0, surface: 'street' },
  { id: 'c', x: 400, y: 400, surface: 'street' },
], EMPTY_TERRAIN, undefined, 'point-to-point')
const vehicle = requireFixture(createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1 }).vehicles[0])

describe('open route endpoints', () => {
  it('reuses exact static tangent and normal without wrapping endpoints', () => {
    for (const index of [0, 1, Math.floor(path.points.length / 2), path.points.length - 1]) {
      const point = requireFixture(path.points[index])
      const input = { ...vehicle, x: point.x, y: point.y, pathIndex: index }
      const first = getVehicleStepContext(path, input)
      const before = requireFixture(path.points[Math.max(0, first.nearest.index - 3)])
      const after = requireFixture(path.points[Math.min(path.points.length - 1, first.nearest.index + 3)])
      const length = Math.max(0.001, Math.hypot(after.x - before.x, after.y - before.y))
      const tangent = { x: (after.x - before.x) / length, y: (after.y - before.y) / length }
      expect(first.tangent).toEqual(tangent)
      expect(first.normal).toEqual({ x: -tangent.y, y: tangent.x })
      const second = getVehicleStepContext(path, input)
      expect(second.tangent).toBe(first.tangent)
      expect(second.normal).toBe(first.normal)
      expect(path.roadSurface.gradeAt(index)).toBe(path.roadSurface.at(index).grade)
    }
  })

  it('keeps the camera target within the remaining route at the finish', () => {
    const index = path.points.length - 1
    const point = requireFixture(path.points[index])
    const hints = buildRaceCameraHints(path, { ...vehicle, x: point.x, y: point.y, pathIndex: index, speed: 100 })
    expect(hints.target.x).toBeCloseTo(point.x)
    expect(hints.target.y).toBeCloseTo(point.y)
  })

  it('keeps safe recovery at or before the requested bound', () => {
    const index = path.points.length - 1
    const point = requireFixture(path.points[index])
    expect(findNearestSafeTrackIndex(path, { ...vehicle, x: point.x, y: point.y, pathIndex: index }, false, 4)).toBeLessThanOrEqual(4)
  })

  it('pursues the finish instead of wrapping to the start', () => {
    const index = path.points.length - 2
    const point = requireFixture(path.points[index])
    const end = requireFixture(path.points[index + 1])
    const angle = Math.atan2(end.y - point.y, end.x - point.x)
    const rival = { ...vehicle, player: false, lane: 0, ai: createAiDriverState(0), x: point.x, y: point.y, pathIndex: index, angle, speed: 60, vx: Math.cos(angle) * 60, vy: Math.sin(angle) * 60 }
    const result = stepAiVehicle(rival, path, getTrafficState(rival, [], path), 'normal', { deltaSeconds: 0.05 })
    expect(Math.abs(requireFixture(result.ai).steer)).toBeLessThan(0.05)
  })

  it('faces forward when reset at the finish endpoint', () => {
    const index = path.points.length - 1
    const point = requireFixture(path.points[index])
    const behind = requireFixture(path.points[index - 4])
    const reset = resetVehicleToTrack(vehicle, path, { pathIndex: index })
    expect(reset.angle).toBeCloseTo(Math.atan2(point.y - behind.y, point.x - behind.x))
  })
})

it('reacquires distant asphalt after leaving an open route, without snapping to a road while on grass', () => {
  const targetIndex = path.points.length - 5
  const target = requireFixture(path.points[targetIndex])
  const stale = { ...vehicle, pathIndex: 0, z: 0 }
  const grass = getVehicleStepContext(path, { ...stale, x: target.x + 100, y: target.y }, undefined, 12)
  expect(grass.surface).toBe('grass')
  expect(grass.nearest.index).toBeLessThanOrEqual(12)
  const rejoined = getVehicleStepContext(path, { ...stale, x: target.x, y: target.y }, undefined, 12)
  expect(rejoined.onRoad).toBe(true)
  expect(rejoined.surface).toBe('street')
  expect(rejoined.nearest.index).toBe(targetIndex)
  expect(rejoined.surfaceHeight).toBe(0)
})

it('does not reacquire an overhead stage deck as ground-level asphalt', () => {
  const bridge = buildRoadPath([
    { x: 0, y: 0, surface: 'street' },
    { x: 400, y: 0, surface: 'street', structure: 'overpass' },
    { x: 1000, y: 0, surface: 'street' },
    { x: 1200, y: 0, surface: 'street' },
  ], EMPTY_TERRAIN, undefined, 'point-to-point')
  const index = bridge.points.findIndex(point => point.x >= 700)
  const point = requireFixture(bridge.points[index])
  const context = getVehicleStepContext(bridge, { ...point, pathIndex: 0, z: 0, grounded: true }, undefined, 12)
  expect(context.onRoad).toBe(false)
  expect(context.surface).toBe('grass')
  expect(context.surfaceHeight).toBe(0)
})
