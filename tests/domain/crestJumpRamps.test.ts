import { describe, expect, it } from 'vitest'
import { WORLD_ELEVATION } from '@/domain/config'
import type { TerrainMap, TrackPoint } from '@/domain/model'
import { findJumpTakeoff } from '@/domain/race/jumpTakeoff'
import { stepVehicleVerticalDynamics } from '@/domain/race/vehicleVerticalDynamics'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildRoadPath } from '@/domain/track/pathBuilder'

const points: TrackPoint[] = [
  { x: 0, y: 16, surface: 'street' },
  { x: 200, y: 16, surface: 'street', structure: 'jump' },
  { x: 350, y: 16, surface: 'street' },
  { x: 850, y: 16, surface: 'street' },
]
const terrain: TerrainMap = {
  cellSize: WORLD_ELEVATION.cellSize,
  cells: Array.from({ length: 10 }, (_, column) =>
    Array.from({ length: 7 }, (_, row) => ({ column: column + 2, row: row - 3, kind: 'hill' as const, level: 2 as const })),
  ).flat(),
}
const speed = 180
const dt = 1 / 60

function sampleCrossing(terrainMap: TerrainMap) {
  const path = buildRoadPath(points, terrainMap, undefined, 'point-to-point')
  const lip = path.roadSurface.jumpLips[0]
  if (!lip) throw new Error('Expected a jump lip')
  const halfStep = speed * dt / 2
  const before = { x: lip.center.x - halfStep, y: lip.center.y, grounded: true, pathIndex: lip.beforeIndex }
  const after = { x: lip.center.x + halfStep, y: lip.center.y, vx: speed, vy: 0 }
  const previous = path.roadSurface.at(lip.beforeIndex, before)
  const receiving = path.roadSurface.at(lip.afterIndex, after)
  const takeoff = findJumpTakeoff(path, before, after, previous.structureRunId)
  if (!takeoff) throw new Error('Expected a supported crossing')
  return { lip, previous, receiving, takeoff }
}

describe('jump takeoff at a two-level hill crest', () => {
  it('keeps raised support through the lip and releases upward onto the receiving grade', () => {
    const { lip, previous, receiving, takeoff } = sampleCrossing(terrain)
    expect(lip.crestHeight).toBeCloseTo(2 * WORLD_ELEVATION.levelHeight)
    expect(previous.height).toBeGreaterThan(2 * WORLD_ELEVATION.levelHeight)
    expect(previous.height).toBeLessThan(lip.height)
    expect(receiving.structureHeight).toBe(0)
    expect(takeoff.height).toBeCloseTo(3 * WORLD_ELEVATION.levelHeight)
    expect(takeoff.grade).toBeCloseTo(Math.atan2(WORLD_ELEVATION.levelHeight, lip.length))

    const result = stepVehicleVerticalDynamics({ z: previous.height, grounded: true, verticalVelocity: 0,
      suspensionCompression: 0, landingIntensity: 0 }, {
      previousSurfaceHeight: previous.height, surfaceHeight: receiving.height, grade: receiving.grade,
      longitudinalSpeed: takeoff.longitudinalSpeed, previousOverRoad: true, overRoad: true, jumpTakeoff: takeoff,
    }, dt)
    expect(result).toMatchObject({ grounded: false, contactLoad: 0 })
    expect(result.z).toBeCloseTo(takeoff.height)
    expect(result.verticalVelocity).toBeCloseTo(speed * Math.sin(takeoff.grade))
  })

  it('keeps the existing lane-sampled launch grade on a regular uphill lip', () => {
    const { lip, receiving, takeoff } = sampleCrossing(EMPTY_TERRAIN)
    expect(lip.crestHeight).toBeUndefined()
    expect(receiving.structureHeight).toBe(0)
    expect(takeoff.height).toBeCloseTo(WORLD_ELEVATION.levelHeight)
    expect(takeoff.grade).toBeCloseTo(lip.grade)
  })
})

it('preserves level two terrain underneath a bridge', () => {
  const bridge = points.map(point => point.structure === 'jump' ? { ...point, structure: 'overpass' as const } : point)
  const path = buildRoadPath(bridge, terrain, undefined, 'point-to-point')
  const index = path.points.findIndex(point => point.x >= 260)
  const deck = path.roadSurface.at(index)
  expect(deck.terrainHeight).toBeCloseTo(2 * WORLD_ELEVATION.levelHeight)
  expect(deck.structureHeight).toBeGreaterThan(0)
  expect(deck.height).toBeCloseTo(deck.terrainHeight + deck.structureHeight)
})
