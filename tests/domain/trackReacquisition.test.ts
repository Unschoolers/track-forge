import { describe, expect, it } from 'vitest'
import { ROAD_GEOMETRY, WORLD_ELEVATION } from '@/domain/config'
import { getVehicleStepContext } from '@/domain/race/trackContext'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildRoadPath, type NearestPathPoint, type RoadPath } from '@/domain/track/pathBuilder'
import { requireFixture } from '../fixtures/requireFixture'

type Contact = Parameters<typeof getVehicleStepContext>[1]

/** Independent exhaustive reference: traversal order is the tie breaker. */
function exhaustiveContact(path: RoadPath, vehicle: Contact): NearestPathPoint {
  let nearest: NearestPathPoint | undefined
  let compatible: NearestPathPoint | undefined
  const terrainHeight = path.roadSurface.at(vehicle.pathIndex, vehicle).terrainHeight
  for (const [index, point] of path.points.entries()) {
    const distance = Math.hypot(point.x - vehicle.x, point.y - vehicle.y)
    if (!nearest || distance < nearest.distance) nearest = { index, point, distance }
    if (distance > ROAD_GEOMETRY.onRoadRadius || (compatible && distance >= compatible.distance)) continue
    if (Math.abs(terrainHeight + path.roadSurface.at(index).structureHeight - vehicle.z) <= WORLD_ELEVATION.levelHeight / 2) {
      compatible = { index, point, distance }
    }
  }
  return requireFixture(compatible ?? nearest)
}

function testContact(path: RoadPath, vehicle: Contact): void {
  const local = requireFixture(path.points[vehicle.pathIndex])
  const distance = Math.hypot(local.x - vehicle.x, local.y - vehicle.y)
  const exhaustive = exhaustiveContact(path, vehicle)
  const index = exhaustive.distance <= ROAD_GEOMETRY.onRoadRadius || distance > 72
    ? exhaustive.index : vehicle.pathIndex
  expect(getVehicleStepContext(path, vehicle, undefined, 0)).toEqual(
    getVehicleStepContext(path, { ...vehicle, pathIndex: index }, undefined, 0, true),
  )
}

const points = [
  { x: 0, y: 0, surface: 'street', structure: 'overpass' },
  { x: 900, y: 0, surface: 'street' },
  { x: 900, y: 65, surface: 'street' },
  { x: 0, y: 65, surface: 'street' },
] as const

describe('closed-circuit contact reacquisition', () => {
  it.each([false, true])('matches exhaustive contact with stale route positions, bridge levels and far grass (reversed=%s)', reversed => {
    const path = buildRoadPath(points, EMPTY_TERRAIN, Infinity, 'circuit', reversed)
    expect(path.closed).toBe(true)
    for (let index = 0; index < path.points.length; index += 17) {
      const sample = requireFixture(path.points[index])
      const staleIndex = (index + Math.floor(path.points.length / 2)) % path.points.length
      for (const z of [0, 12, 24]) {
        for (const offset of [0, 41.99999999999999, 42, 42.00000000000001, 100, 900]) {
          testContact(path, { x: sample.x, y: sample.y + offset, pathIndex: staleIndex, z, grounded: true, player: true })
        }
      }
    }
  })

  it('keeps the earliest equal-distance sample rather than the later sample', () => {
    const path = buildRoadPath(points, EMPTY_TERRAIN)
    const first = requireFixture(path.points[0])
    const tied: RoadPath = { ...path, points: [...path.points, first] }
    const vehicle = { x: first.x, y: first.y, z: 0, pathIndex: Math.floor(path.points.length / 2), grounded: true, player: true }
    const result = getVehicleStepContext(tied, vehicle, undefined, 0)
    expect(result.nearest.index).toBe(0)
    expect(result.nearest.distance).toBe(0)
    expect(result.onRoad).toBe(true)
  })

  it('does not prune a farther height-compatible deck after finding a closer lower road', () => {
    const path = buildRoadPath(points, EMPTY_TERRAIN)
    const index = path.points.findIndex(point => point.segment === 0 && point.x > 450)
    const deck = requireFixture(path.points[index])
    const vehicle = { x: deck.x, y: deck.y + ROAD_GEOMETRY.onRoadRadius, z: WORLD_ELEVATION.levelHeight, pathIndex: 0, player: true, grounded: true }
    const context = getVehicleStepContext(path, vehicle, undefined, 0)
    expect(context.nearest.index).toBe(exhaustiveContact(path, vehicle).index)
    expect(context.nearest.point.segment).toBe(0)
    expect(context.onRoad).toBe(true)
  })
})
