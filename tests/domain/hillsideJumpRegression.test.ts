import { describe, expect, it } from 'vitest'
import { WORLD_ELEVATION } from '@/domain/config'
import { CAR_IDS, type CarId, type TerrainMap, type TrackPoint } from '@/domain/model'
import { createRace } from '@/domain/race/raceFactory'
import { stepRace } from '@/domain/race/raceEngine'
import type { RaceState } from '@/domain/race/raceState'
import { raceVehicleContext } from '@/domain/race/raceVehicleStepper'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { requireFixture } from '../fixtures/requireFixture'

// Danger Crossover's approach, jump, and landing only. The local two-level
// hillside reproduces its lateral height difference without a full track export.
const points: TrackPoint[] = [
  { x: 610.364645963485, y: 802.0530310140293, surface: 'street', curve: 'smooth', tension: 0.5 },
  { x: 710.079250270352, y: 962.6935987450647, surface: 'street', curve: 'smooth', tension: 0.5 },
  { x: 932.7700724768335, y: 1379.5662265901028, surface: 'street', curve: 'smooth', tension: 0.5, structure: 'jump' },
  { x: 1010.525334070119, y: 1523.8080125622155, surface: 'dirt', curve: 'smooth', tension: 0.5 },
  { x: 1179.7282799566672, y: 1809.0846203929896, surface: 'street', curve: 'smooth', tension: 0.5 },
  { x: 1291.2721586190705, y: 1997.1478905823515, surface: 'street', curve: 'smooth', tension: 0.5 },
]
const hillRows = [
  '2222222222211111', '2222222222221111', '2222222222221111', '2222222222222111',
  '2222222222222111', '2222222222222211', '2222222222222211', '2222222222222221',
  '2222222222222221', '2222222222222211', '2222122222222211', '2221112222222111',
  '2221111122221111', '2211111111111111', '2111111111111111', '2111111111111111',
]
const terrain: TerrainMap = {
  cellSize: 32,
  cells: hillRows.flatMap((row, y) => [...row].map((level, x) => ({
    column: 24 + x, row: 39 + y, kind: 'hill' as const,
    ...(level === '2' ? { level: 2 as const } : {}),
  }))),
}
const path = buildRoadPath(points, terrain, undefined, 'point-to-point')
const lip = requireFixture(path.roadSurface.jumpLips[0])
const input = { steering: 0, throttle: 0.4, braking: false }
const random = { next: () => 0.5 }
const dt = 1 / 60

function rampPosition(along: number, across: number) {
  return {
    x: lip.center.x + along * lip.tangent.x - across * lip.tangent.y,
    y: lip.center.y + along * lip.tangent.y + across * lip.tangent.x,
  }
}
function raceAtLip(car: CarId, offset: number): RaceState {
  const base = createRace({ path, routeKind: 'point-to-point', playerCar: car, difficulty: 'hard', laps: 1 })
  const position = rampPosition(-1.5, offset)
  const support = path.roadSurface.at(lip.beforeIndex, position)
  const speed = 180
  return {
    ...base, phase: 'running', countdown: 0, vehicles: [{
      ...requireFixture(base.vehicles[0]), ...position, z: support.height,
      pathIndex: lip.beforeIndex, angle: Math.atan2(lip.tangent.y, lip.tangent.x),
      speed, vx: speed * lip.tangent.x, vy: speed * lip.tangent.y,
      grounded: true, structureRunId: support.structureRunId,
    }],
  }
}

describe('two-level hillside jump to dirt, with actual player input', () => {
  it.each(CAR_IDS.flatMap(car => [-38, 0, 38].map(offset => ({ car, offset }))))(
    '$car launches and lands once from supported lane $offset', ({ car, offset }) => {
      const race = raceAtLip(car, offset)
      const before = requireFixture(race.vehicles[0])
      const contact = raceVehicleContext(race, before)
      expect(contact.onRoad).toBe(true)
      expect(contact.structureRunId).toBe(lip.runId)

      let result = stepRace(race, input, dt, random)
      const launched = requireFixture(result.state.vehicles[0])
      expect(launched.grounded).toBe(false)
      expect(launched.jumpFlight).toBe(true)
      expect(launched.verticalVelocity).toBeGreaterThan(0)
      expect(launched.z).toBeCloseTo(path.terrainSurface.heightAt(rampPosition(0, offset)) + WORLD_ELEVATION.levelHeight, 4)
      expect(result.events.filter(event => event.type === 'vehicle-jumped')).toHaveLength(1)

      let landings = 0
      for (let tick = 0; tick < 120 && !result.state.vehicles[0]?.grounded; tick++) {
        result = stepRace(result.state, input, dt, random)
        expect(result.events.some(event => event.type === 'vehicle-recovered')).toBe(false)
        expect(result.state.vehicles[0]?.bridgeFallSeconds).toBeUndefined()
        const landed = result.events.filter(event => event.type === 'vehicle-landed')
        for (const event of landed) expect(event.jump).toBe(true)
        landings += landed.length
      }
      const after = requireFixture(result.state.vehicles[0])
      expect(after.grounded).toBe(true)
      expect(after.jumpFlight).toBe(false)
      expect(landings).toBe(1)
    },
  )
})
