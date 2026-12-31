import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it } from 'vitest'
import { asTrackId } from '@/domain/model'
import { createRace } from '@/domain/race/raceFactory'
import { stepRace } from '@/domain/race/raceEngine'
import {
  getVehicleStepContext,
  prepareRoadContacts,
  resetVehicleToTrack,
} from '@/domain/race/trackContext'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { validateTrack } from '@/domain/track/trackValidation'

// A race-ready route with two crossing branches only 73 path samples apart.
const points = [
  { x: -84, y: -70, surface: 'street' },
  { x: 84, y: 70, surface: 'street' },
  { x: -84, y: 70, surface: 'street', structure: 'overpass' },
  { x: 84, y: -70, surface: 'street' },
  { x: 300, y: -70, surface: 'street' },
  { x: 300, y: -300, surface: 'street' },
  { x: -300, y: -300, surface: 'street' },
  { x: -300, y: -70, surface: 'street' },
  { x: -84, y: -70, surface: 'street' },
] as const
const path = buildRoadPath(points, EMPTY_TERRAIN)
const crossing = requireFixture(path.crossings.find(({ key }) => key === '0:2'))
const noInput = { steering: 0, throttle: 0, braking: false }
const random = { next: () => 0.99 }

function raceAtCrossing(lane: number, reversed: boolean) {
  const direction = reversed ? -1 : 1
  const index = crossing.firstPathIndex - direction * 10
  const point = requireFixture(path.points[index])
  const next = requireFixture(path.points[index + direction])
  const length = Math.hypot(next.x - point.x, next.y - point.y)
  const tx = (next.x - point.x) / length
  const ty = (next.y - point.y) / length
  const base = createRace({ recoveryCheckpoints: [0.25, 0.5, 0.75],
    path,
    playerCar: 'blue',
    difficulty: 'normal',
    laps: 3,
    reversed,
  })
  const vehicle = {
    ...requireFixture(base.vehicles[0]),
    x: point.x - ty * lane,
    y: point.y + tx * lane,
    angle: Math.atan2(ty, tx),
    vx: tx * 120,
    vy: ty * 120,
    speed: 120,
    pathIndex: index,
    z: 0,
    grounded: true,
    verticalVelocity: 0,
    contactLoad: 1,
  }
  return {
    ...base,
    vehicles: [vehicle],
    phase: 'running' as const,
    countdown: 0,
  }
}

describe('road branch continuity', () => {
  it('preserves exact wrapped static geometry and does not retain frames across rebuilt paths', () => {
    const count = path.points.length
    for (const index of [0, count - 1, crossing.firstPathIndex, crossing.secondPathIndex]) {
      const point = requireFixture(path.points[index])
      const input = { x: point.x, y: point.y, z: path.roadSurface.at(index).height, pathIndex: index }
      const first = getVehicleStepContext(path, input)
      const before = requireFixture(path.points[(first.nearest.index - 3 + count) % count])
      const after = requireFixture(path.points[(first.nearest.index + 3) % count])
      const length = Math.max(0.001, Math.hypot(after.x - before.x, after.y - before.y))
      expect(first.tangent).toEqual({ x: (after.x - before.x) / length, y: (after.y - before.y) / length })
      expect(getVehicleStepContext(path, input).tangent).toBe(first.tangent)
      expect(path.roadSurface.gradeAt(index - count)).toBe(path.roadSurface.at(index).grade)
    }
    const rebuilt = buildRoadPath(points, EMPTY_TERRAIN)
    const point = requireFixture(path.points[0])
    const input = { x: point.x, y: point.y, z: 0, pathIndex: 0 }
    const first = getVehicleStepContext(path, input)
    const second = getVehicleStepContext(rebuilt, input)
    expect(second.tangent).toEqual(first.tangent)
    expect(second.tangent).not.toBe(first.tangent)
  })

  it('keeps an Arcade player on the followed arm of a narrow hairpin', () => {
    const hairpin = buildRoadPath([
      { x: 0, y: 0, surface: 'street' },
      { x: 200, y: 0, surface: 'street' },
      { x: 200, y: 20, surface: 'street' },
      { x: 0, y: 20, surface: 'street' },
    ], EMPTY_TERRAIN)
    const index = hairpin.points.findIndex((point) => point.segment === 0 && point.x > 100)
    const point = requireFixture(hairpin.points[index])
    const base = createRace({ recoveryCheckpoints: [0.25, 0.5, 0.75], path: hairpin, playerCar: 'blue', difficulty: 'normal', laps: 3 })
    let race = {
      ...base,
      phase: 'running' as const,
      vehicles: [{ ...requireFixture(base.vehicles[0]), x: point.x, y: 15, angle: 0,
        vx: 60, vy: 0, speed: 60, pathIndex: index }],
    }
    for (let frame = 0; frame < 20; frame += 1) {
      race = stepRace(race, noInput, 1 / 60, random).state as typeof race
      const current = requireFixture(race.vehicles[0])
      expect(requireFixture(hairpin.points[current.pathIndex]).segment, `frame ${frame}`).toBe(0)
    }
  })

  it('uses the race-ready crossing where both branches lie in the local search window', () => {
    expect(
      validateTrack(
        {
          id: asTrackId('crossing-regression'),
          name: 'Crossing regression',
          version: 8,
          points,
          trees: [],
          terrain: EMPTY_TERRAIN,
          recoveryCheckpoints: [0.5],
          lighting: 'day',
          createdAt: 1,
          updatedAt: 1,
        },
        path.totalLength,
      ).ready,
    ).toBe(true)
    expect(path.totalLength).toBeCloseTo(2164, -1)
    expect(crossing.firstPathIndex).toBe(16)
    expect(crossing.secondPathIndex).toBe(89)
  })

  it.each([false, true])(
    'keeps the lower road and height across lanes while driving (reversed: %s)',
    (reversed) => {
      for (const lane of [-20, -10, 0, 10, 20]) {
        let race = raceAtCrossing(lane, reversed)
        for (let frame = 0; frame < 45; frame += 1) {
          race = stepRace(race, noInput, 1 / 60, random).state as typeof race
          const vehicle = requireFixture(race.vehicles[0])
          const context = getVehicleStepContext(path, vehicle)
          expect(
            context.nearest.point.segment,
            `lane ${lane}, frame ${frame}`,
          ).toBe(0)
          expect(context.onRoad, `lane ${lane}, frame ${frame}`).toBe(true)
          expect(vehicle.z, `lane ${lane}, frame ${frame}`).toBeCloseTo(0)
          expect(vehicle.grounded, `lane ${lane}, frame ${frame}`).toBe(true)
          expect(vehicle.lap, `lane ${lane}, frame ${frame}`).toBe(0)
          expect(vehicle.nextSector, `lane ${lane}, frame ${frame}`).toBe(1)
        }
        const direction = reversed ? -1 : 1
        expect(
          direction *
            (requireFixture(race.vehicles[0]).pathIndex - crossing.firstPathIndex),
        ).toBeGreaterThan(0)
      }
    },
  )

  it('retains either road when the other crossing branch is closer in 2D', () => {
    const lower = requireFixture(path.points[crossing.firstPathIndex])
    const upper = requireFixture(path.points[crossing.secondPathIndex])
    const lowerContext = getVehicleStepContext(path, {
      x: upper.x,
      y: upper.y,
      z: 0,
      pathIndex: crossing.firstPathIndex,
    })
    const upperContext = getVehicleStepContext(path, {
      x: lower.x,
      y: lower.y,
      z: 24,
      pathIndex: crossing.secondPathIndex,
    })

    expect(lowerContext.nearest.point.segment).toBe(0)
    expect(lowerContext.surfaceHeight).toBeCloseTo(0)
    expect(upperContext.nearest.point.segment).toBe(2)
    expect(upperContext.surfaceHeight).toBeCloseTo(24)
  })

  it('keeps its route through a same-level crossing when the other arm is closer', () => {
    const flat = buildRoadPath(
      points.map((point) => ({ ...point, structure: 'surface' as const })),
      EMPTY_TERRAIN,
    )
    const flatCrossing = requireFixture(
      flat.crossings.find(({ key }) => key === '0:2'),
    )
    const lower = requireFixture(flat.points[flatCrossing.firstPathIndex])
    const other = requireFixture(flat.points[flatCrossing.secondPathIndex])
    const first = getVehicleStepContext(flat, {
      x: other.x,
      y: other.y,
      z: 0,
      pathIndex: flatCrossing.firstPathIndex,
    })
    const second = getVehicleStepContext(flat, {
      x: lower.x,
      y: lower.y,
      z: 0,
      pathIndex: flatCrossing.secondPathIndex,
    })

    expect(first.nearest.point.segment).toBe(0)
    expect(second.nearest.point.segment).toBe(2)
  })

  it.each([false, true])(
    'tracks an inside lane around a close hairpin with small steps (reversed: %s)',
    (reversed) => {
      const hairpin = buildRoadPath(
        [
          { x: 0, y: 0, surface: 'street' },
          { x: 600, y: 0, surface: 'street' },
          { x: 600, y: 50, surface: 'street' },
          { x: 0, y: 50, surface: 'street' },
          { x: -300, y: 50, surface: 'street' },
          { x: -300, y: -150, surface: 'street' },
          { x: -300, y: -300, surface: 'street' },
          { x: 0, y: -300, surface: 'street' },
          { x: 0, y: 0, surface: 'street' },
        ],
        EMPTY_TERRAIN,
      )
      const count = hairpin.points.length
      const lanePoint = (index: number) => {
        const point = requireFixture(hairpin.points[index])
        const before = requireFixture(hairpin.points[(index + count - 1) % count])
        const after = requireFixture(hairpin.points[(index + 1) % count])
        const length = Math.hypot(after.x - before.x, after.y - before.y)
        return {
          x: point.x - ((after.y - before.y) / length) * 20,
          y: point.y + ((after.x - before.x) / length) * 20,
        }
      }
      const direction = reversed ? -1 : 1
      const start = reversed ? 180 : 0
      const end = reversed ? 0 : 180
      let previousIndex = start
      let previousPosition = lanePoint(start)
      let maximumStep = 0
      for (
        let index = start + direction;
        reversed ? index >= end : index <= end;
        index += direction
      ) {
        const from = lanePoint(index - direction)
        const to = lanePoint(index)
        for (let step = 1; step <= 4; step += 1) {
          const position = {
            x: from.x + ((to.x - from.x) * step) / 4,
            y: from.y + ((to.y - from.y) * step) / 4,
          }
          maximumStep = Math.max(
            maximumStep,
            Math.hypot(
              position.x - previousPosition.x,
              position.y - previousPosition.y,
            ),
          )
          previousPosition = position
          const context = getVehicleStepContext(hairpin, {
            ...position,
            z: 0,
            pathIndex: previousIndex,
          })
          previousIndex = context.nearest.index
          expect(context.onRoad).toBe(true)
        }
        if (index === 95 || index === 115 || index === 150) {
          expect(previousIndex, `sample ${index}`).toBeGreaterThanOrEqual(
            index - 2,
          )
          expect(previousIndex, `sample ${index}`).toBeLessThanOrEqual(
            index + 2,
          )
          expect(
            requireFixture(hairpin.points[previousIndex]).segment,
            `sample ${index}`,
          ).toBe(requireFixture(hairpin.points[index]).segment)
        }
      }
      expect(maximumStep).toBeLessThan(2.31)
      expect(previousIndex).toBe(end)
    },
  )

  it('retains the lower road at a closely spaced crossing', () => {
    const closePath = buildRoadPath(
      [
        { x: -28, y: -28, surface: 'street' },
        { x: 28, y: 28, surface: 'street' },
        { x: -28, y: 28, surface: 'street', structure: 'overpass' },
        { x: 28, y: -28, surface: 'street' },
        { x: 300, y: -28, surface: 'street' },
        { x: 300, y: -300, surface: 'street' },
        { x: -300, y: -300, surface: 'street' },
        { x: -300, y: -28, surface: 'street' },
        { x: -28, y: -28, surface: 'street' },
      ],
      EMPTY_TERRAIN,
    )
    const closeCrossing = requireFixture(
      closePath.crossings.find(({ key }) => key === '0:2'),
    )
    expect(closeCrossing.secondPathIndex - closeCrossing.firstPathIndex).toBe(
      26,
    )
    const upper = requireFixture(closePath.points[closeCrossing.secondPathIndex])
    const context = getVehicleStepContext(closePath, {
      x: upper.x,
      y: upper.y,
      z: 0,
      pathIndex: closeCrossing.firstPathIndex,
    })

    expect(context.onRoad).toBe(true)
    expect(context.nearest.point.segment).toBe(0)
    expect(context.surfaceHeight).toBe(0)
  })

  it.each([false, true])(
    'retains the raised deck across the crossing while driving (reversed: %s)',
    (reversed) => {
      const direction = reversed ? -1 : 1
      const index = crossing.secondPathIndex - direction * 4
      const point = requireFixture(path.points[index])
      const next = requireFixture(path.points[index + direction])
      const length = Math.hypot(next.x - point.x, next.y - point.y)
      const tx = (next.x - point.x) / length
      const ty = (next.y - point.y) / length
      for (const lane of [-10, 0, 10]) {
        const position = { x: point.x - ty * lane, y: point.y + tx * lane }
        const surface = path.roadSurface.at(index, position)
        const base = createRace({ recoveryCheckpoints: [0.25, 0.5, 0.75],
          path,
          playerCar: 'blue',
          difficulty: 'normal',
          laps: 3,
          reversed,
        })
        let race = {
          ...base,
          phase: 'running' as const,
          countdown: 0,
          vehicles: [
            {
              ...requireFixture(base.vehicles[0]),
              ...position,
              angle: Math.atan2(ty, tx),
              vx: tx * 40,
              vy: ty * 40,
              speed: 40,
              pathIndex: index,
              z: surface.height,
              structureRunId: surface.structureRunId,
              grounded: true,
              verticalVelocity: 0,
              contactLoad: 1,
            },
          ],
        }
        for (let frame = 0; frame < 60; frame += 1) {
          race = stepRace(race, noInput, 1 / 60, random).state as typeof race
          const vehicle = requireFixture(race.vehicles[0])
          const context = getVehicleStepContext(path, vehicle)
          expect(
            context.nearest.point.segment,
            `lane ${lane}, frame ${frame}`,
          ).toBe(2)
          expect(context.onRoad, `lane ${lane}, frame ${frame}`).toBe(true)
          expect(vehicle.z, `lane ${lane}, frame ${frame}`).toBeGreaterThan(15)
          expect(vehicle.grounded, `lane ${lane}, frame ${frame}`).toBe(true)
        }
        expect(
          direction *
            (requireFixture(race.vehicles[0]).pathIndex - crossing.secondPathIndex),
        ).toBeGreaterThan(0)
      }
    },
  )

  it.each([
    { level: 'lower', z: 0, targetIndex: crossing.secondPathIndex, segment: 0 },
    { level: 'deck', z: 24, targetIndex: crossing.firstPathIndex, segment: 2 },
  ])(
    'reacquires the $level road at a crossing from a distant route position',
    ({ z, targetIndex, segment }) => {
      const target = requireFixture(path.points[targetIndex])
      const context = getVehicleStepContext(path, {
        x: target.x,
        y: target.y,
        z,
        pathIndex: 180,
      })

      expect(context.onRoad).toBe(true)
      expect(context.nearest.point.segment).toBe(segment)
      expect(context.surfaceHeight).toBeCloseTo(z)
    },
  )

  it('finds the lower branch when the route position still points at the deck', () => {
    const lower = requireFixture(path.points[crossing.firstPathIndex])
    const context = getVehicleStepContext(path, {
      x: lower.x,
      y: lower.y,
      z: 0,
      pathIndex: crossing.secondPathIndex,
    })

    expect(context.onRoad).toBe(true)
    expect(context.nearest.point.segment).toBe(0)
    expect(context.surfaceHeight).toBe(0)
  })

  it('uses ground support below a deck when there is no lower road', () => {
    const bridge = buildRoadPath(
      [
        { x: 0, y: 0, surface: 'street', structure: 'overpass' },
        { x: 500, y: 0, surface: 'street' },
      ],
      EMPTY_TERRAIN,
    )
    const index = bridge.points.findIndex((point) => point.x > 240)
    const point = requireFixture(bridge.points[index])
    const context = getVehicleStepContext(bridge, {
      ...point,
      z: 0,
      pathIndex: index,
    })

    expect(context.onRoad).toBe(false)
    expect(context.surfaceHeight).toBe(0)
    expect(context.safeAboveWater).toBe(false)
  })

  it('resets an under-deck vehicle onto the elevated road', () => {
    const bridge = buildRoadPath(
      [
        { x: 0, y: 0, surface: 'street', structure: 'overpass' },
        { x: 500, y: 0, surface: 'street' },
      ],
      EMPTY_TERRAIN,
    )
    const index = bridge.points.findIndex((point) => point.x > 240)
    const point = requireFixture(bridge.points[index])
    const race = createRace({ recoveryCheckpoints: [0.25, 0.5, 0.75],
      path: bridge,
      playerCar: 'blue',
      difficulty: 'normal',
      laps: 3,
    })
    const reset = resetVehicleToTrack(
      {
        ...requireFixture(race.vehicles[0]),
        x: point.x,
        y: point.y,
        z: 0,
        pathIndex: index,
        grounded: true,
      },
      bridge,
    )

    expect(reset.pathIndex).toBe(index)
    expect(reset.z).toBe(24)
    expect(reset.grounded).toBe(true)
  })

  it('falls below the deck onto terrain without snapping upward', () => {
    const bridge = buildRoadPath(
      [
        { x: -300, y: 16, surface: 'street', structure: 'overpass' },
        { x: 300, y: 16, surface: 'street' },
      ],
      EMPTY_TERRAIN,
    )
    const index = bridge.points.findIndex((point) => point.x >= 16)
    const point = requireFixture(bridge.points[index])
    const base = createRace({
      path: bridge,
      playerCar: 'blue',
      difficulty: 'normal',
      laps: 3,
    })
    let race = {
      ...base,
      phase: 'running' as const,
      countdown: 0,
      vehicles: [
        {
          ...requireFixture(base.vehicles[0]),
          x: point.x,
          y: point.y,
          z: 13,
          pathIndex: index,
          grounded: false,
          verticalVelocity: -1,
          vx: 0,
          vy: 0,
          speed: 0,
        },
      ],
    }
    let result = stepRace(race, noInput, 1 / 60, random)
    race = result.state as typeof race
    expect(requireFixture(race.vehicles[0]).z).toBeLessThan(13)
    expect(requireFixture(race.vehicles[0]).grounded).toBe(false)
    expect(race.phase).toBe('running')
    for (
      let frame = 0;
      frame < 90 && !requireFixture(race.vehicles[0]).grounded;
      frame += 1
    ) {
      result = stepRace(race, noInput, 1 / 60, random)
      race = result.state as typeof race
    }
    expect(requireFixture(race.vehicles[0]).grounded).toBe(true)
    expect(requireFixture(race.vehicles[0]).z).toBe(0)
    expect(race.phase).toBe('running')
  })

  it('lands on the deck when falling from above it', () => {
    const bridge = buildRoadPath(
      [
        { x: -300, y: 16, surface: 'street', structure: 'overpass' },
        { x: 300, y: 16, surface: 'street' },
      ],
      EMPTY_TERRAIN,
    )
    const index = bridge.points.findIndex((point) => point.x >= 16)
    const point = requireFixture(bridge.points[index])
    const base = createRace({
      path: bridge,
      playerCar: 'blue',
      difficulty: 'normal',
      laps: 3,
    })
    let race = {
      ...base,
      phase: 'running' as const,
      countdown: 0,
      vehicles: [
        {
          ...requireFixture(base.vehicles[0]),
          x: point.x,
          y: point.y,
          z: 25,
          pathIndex: index,
          grounded: false,
          verticalVelocity: -20,
          vx: 0,
          vy: 0,
          speed: 0,
        },
      ],
    }
    for (
      let frame = 0;
      frame < 30 && !requireFixture(race.vehicles[0]).grounded;
      frame += 1
    ) {
      race = stepRace(race, noInput, 1 / 60, random).state as typeof race
    }
    expect(requireFixture(race.vehicles[0]).grounded).toBe(true)
    expect(requireFixture(race.vehicles[0]).z).toBe(24)
  })


  it('keeps the on-road route search bounded', () => {
    const index = 6
    const point = requireFixture(path.points[index])
    let pointReads = 0
    const points = new Proxy(path.points, {
      get(target, property, receiver) {
        if (typeof property === 'string' && /^\d+$/.test(property))
          pointReads += 1
        return Reflect.get(target, property, receiver)
      },
    })
    const context = getVehicleStepContext(
      { ...path, points },
      {
        x: point.x,
        y: point.y,
        z: 0,
        pathIndex: index,
      },
    )

    expect(context.onRoad).toBe(true)
    expect(pointReads).toBeLessThanOrEqual(165)
  })

  it('reacquires another road after departing the current road footprint', () => {
    const parallel = buildRoadPath(
      [
        { x: 0, y: 0, surface: 'street' },
        { x: 600, y: 0, surface: 'street' },
        { x: 600, y: 60, surface: 'street' },
        { x: 0, y: 60, surface: 'street' },
      ],
      EMPTY_TERRAIN,
    )
    const oldIndex = parallel.points.findIndex((point) => point.x > 280)
    const newIndex = parallel.points.findIndex(
      (point) => point.segment === 2 && point.x < 300,
    )
    const target = requireFixture(parallel.points[newIndex])
    const context = getVehicleStepContext(parallel, {
      ...target,
      z: 0,
      pathIndex: oldIndex,
    })

    expect(context.onRoad).toBe(true)
    expect(context.nearest.index).toBe(newIndex)
  })

  it('follows ordinary bridge entry and exit in either travel direction', () => {
    const bridge = buildRoadPath(
      [
        { x: 0, y: 0, surface: 'street' },
        { x: 160, y: 0, surface: 'street', structure: 'overpass' },
        { x: 520, y: 0, surface: 'street' },
        { x: 680, y: 0, surface: 'street' },
      ],
      EMPTY_TERRAIN,
    )
    for (const reversed of [false, true]) {
      let index = reversed ? bridge.points.length - 1 : 0
      let z = 0
      const heights: number[] = []
      for (let step = 0; step < bridge.points.length; step += 1) {
        const target = reversed ? bridge.points.length - 1 - step : step
        const point = requireFixture(bridge.points[target])
        const context = getVehicleStepContext(bridge, {
          ...point,
          z,
          pathIndex: index,
        })
        expect(context.onRoad).toBe(true)
        expect(context.nearest.index).toBe(target)
        expect(Math.abs(context.surfaceHeight - z)).toBeLessThan(3)
        z = context.surfaceHeight
        index = context.nearest.index
        heights.push(z)
      }
      expect(Math.max(...heights)).toBe(24)
      expect(heights.at(-1)).toBe(0)
    }
  })

  it('reacquires a distant road after leaving the previous route', () => {
    const targetIndex = 180
    const target = requireFixture(path.points[targetIndex])
    const context = getVehicleStepContext(path, {
      x: target.x,
      y: target.y,
      z: 0,
      pathIndex: crossing.firstPathIndex,
    })

    expect(context.onRoad).toBe(true)
    expect(context.nearest.index).toBe(targetIndex)
    expect(context.surfaceHeight).toBe(0)
  })
})

it('retains the nearest off-road circuit sample across distant groups and repeat lookups', () => {
  const circuit = buildRoadPath([
    { x: -800, y: -500, surface: 'street' },
    { x: 800, y: -500, surface: 'street' },
    { x: 800, y: 500, surface: 'street' },
    { x: -800, y: 500, surface: 'street' },
    { x: -800, y: -500, surface: 'street' },
  ], EMPTY_TERRAIN)
  expect(circuit.closed).toBe(true)
  for (const target of [{ x: 1200, y: 200 }, { x: -1100, y: 800 }, { x: 40, y: -950 }]) {
    const distances = circuit.points.map(point => Math.hypot(point.x - target.x, point.y - target.y))
    const distance = Math.min(...distances)
    const context = getVehicleStepContext(circuit, { ...target, z: 0, pathIndex: 0 }, undefined, 0)
    expect(context.onRoad).toBe(false)
    expect(context.nearest.index).toBe(distances.indexOf(distance))
    expect(context.nearest.distance).toBe(distance)
  }
})

it.each(['circuit', 'point-to-point'] as const)('can cancel and retry %s road preparation without losing the far end', route => {
  const points = [
    { x: 0, y: 0, surface: 'street' as const },
    { x: 2000, y: 0, surface: 'street' as const },
    { x: 2000, y: 1800, surface: 'street' as const },
    { x: 0, y: 1800, surface: 'street' as const },
  ]
  if (route === 'circuit') points.push(requireFixture(points[0]))
  const road = buildRoadPath(points, EMPTY_TERRAIN, Infinity, route)
  const work = prepareRoadContacts(road)
  expect(work.next().done).toBe(false)
  work.return(undefined)
  expect([...prepareRoadContacts(road)].length).toBeGreaterThan(0)
  expect(prepareRoadContacts(road).next().done).toBe(true)
  const index = Math.floor(road.points.length * .75)
  const target = requireFixture(road.points[index])
  const contact = getVehicleStepContext(road, { ...target, pathIndex: 0, z: 0 })
  expect(contact.nearest.index).toBe(index)
})
