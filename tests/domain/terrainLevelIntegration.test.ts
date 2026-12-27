import { describe, expect, it } from 'vitest'
import { courseIdentity } from '@/application/race/raceRecords'
import { planTerrainExpansionAroundBoundsCenter } from '@/domain/editor/editorGeometry'
import { asTrackId, type TrackPoint } from '@/domain/model'
import { createRace } from '@/domain/race/raceFactory'
import { stepRace } from '@/domain/race/raceEngine'
import type { RaceState } from '@/domain/race/raceState'
import { getVehicleStepContext } from '@/domain/race/trackContext'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { requireFixture } from '../fixtures/requireFixture'
import { ridgeRun } from '../fixtures/ridgeRun'

const levelOneCell = { column: 0, row: 0, kind: 'hill' as const }
const levelTwoCell = { ...levelOneCell, level: 2 as const }
const starter = createStarterTrack(asTrackId('terrain-level-integration'), 1)

describe('terrain level integration', () => {
  it('invalidates cached track geometry when the height alone changes', () => {
    const service = new TrackGeometryService()
    const terrain = { cellSize: 32, cells: [levelOneCell] }
    const first = service.get({ ...starter, terrain })
    const second = service.get({ ...starter, terrain: { ...terrain, cells: [levelTwoCell] } })

    expect(second).not.toBe(first)
  })

  it('separates race records for a height change while retaining legacy identities', () => {
    const terrain = { cellSize: 32, cells: [levelOneCell] }
    const original = { ...starter, terrain }
    const taller = { ...starter, terrain: { ...terrain, cells: [levelTwoCell] } }
    expect(courseIdentity(taller)).not.toBe(courseIdentity(original))
    expect(courseIdentity(original)).toBe('v3:ad8c8b7486504398')
    expect(courseIdentity({ ...original, name: 'Renamed' })).toBe(courseIdentity(original))
  })

  it('preserves level 2 when a creator expands a track', () => {
    const terrain = { cellSize: 32, cells: [levelTwoCell] }
    const result = planTerrainExpansionAroundBoundsCenter(
      [{ x: -50, y: -50, surface: 'street' }, { x: 50, y: 50, surface: 'street' }],
      [], terrain, 2,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('Terrain expansion was unexpectedly rejected')
    expect(result.terrain.cells).toHaveLength(4)
    expect(result.terrain.cells.every(cell => 'level' in cell && cell.level === 2)).toBe(true)
  })

  it.each(['surface', 'overpass'] as const)(
    'supports a car on level 2 with a relative %s road', (structure) => {
      const cells = Array.from({ length: 31 * 31 }, (_, index) => ({
        column: index % 31 - 15,
        row: Math.floor(index / 31) - 15,
        kind: 'hill' as const,
        level: 2 as const,
      }))
      const points: TrackPoint[] = [
        { x: -200, y: -200, surface: 'street', structure },
        { x: 200, y: -200, surface: 'street', structure },
        { x: 200, y: 200, surface: 'street', structure },
        { x: -200, y: 200, surface: 'street', structure },
        { x: -200, y: -200, surface: 'street', structure },
      ]
      const path = buildRoadPath(points, { cellSize: 32, cells })
      const expected = structure === 'overpass' ? 72 : 48
      const race = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 3 })
      const player = requireFixture(race.vehicles[0])
      const context = getVehicleStepContext(path, player)

      expect(context.onRoad).toBe(true)
      expect(context.surfaceHeight).toBeCloseTo(expected)
      expect(player.z).toBeCloseTo(expected)
      const result = stepRace({ ...race, phase: 'running', countdown: 0 },
        { steering: 0, throttle: 0, braking: false }, 1 / 60, { next: () => 0.5 })
      expect(result.state.vehicles[0]?.grounded).toBe(true)
      expect(result.state.vehicles[0]?.z).toBeCloseTo(expected)
    },
  )

  it('drives from ground through both levels and back without unexpected recovery', () => {
    const cells = []
    for (let row = -10; row <= 10; row++) {
      for (let column = 0; column <= 28; column++) {
        cells.push({ column, row, kind: 'hill' as const,
          ...(column >= 12 && column <= 23 ? { level: 2 as const } : {}) })
      }
    }
    const points = [-400, -200, 0, 400, 800, 1200].map(x => ({ x, y: 0, surface: 'street' as const }))
    const path = buildRoadPath(points, { cellSize: 32, cells }, undefined, 'point-to-point')
    const initial = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1, routeKind: 'point-to-point' })
    let race: RaceState = { ...initial, phase: 'running', countdown: 0,
      vehicles: [requireFixture(initial.vehicles[0])] }
    let highest = 0
    let maxStep = 0
    let descended = false
    for (let frame = 0; frame < 1200; frame++) {
      const before = requireFixture(race.vehicles[0])
      const result = stepRace(race, { steering: 0, throttle: 1, braking: false }, 1 / 60, { next: () => 0.5 })
      const after = requireFixture(result.state.vehicles[0])
      expect(result.events.some(event => event.type === 'vehicle-recovered')).toBe(false)
      highest = Math.max(highest, after.z)
      maxStep = Math.max(maxStep, Math.abs(after.z - before.z))
      if (highest > 47 && after.z === 0) descended = true
      race = { ...result.state, phase: 'running', countdown: 0 }
      if (descended) break
    }
    expect(highest).toBeGreaterThan(47)
    expect(descended).toBe(true)
    expect(maxStep).toBeLessThan(4)
  })

  it.each([false, true])('drives both climbs and descents on Ridge Run (reversed=%s)', reversed => {
    const { path, start } = buildTrackGeometry(ridgeRun(reversed))
    const initial = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1, startRatio: start.ratio, reversed })
    let race: RaceState = { ...initial, phase: 'running', countdown: 0, vehicles: [requireFixture(initial.vehicles[0])] }
    const levels: number[] = []
    let maxStep = 0
    for (let frame = 0; frame < 600; frame++) {
      const before = requireFixture(race.vehicles[0])
      const result = stepRace(race, { steering: 0, throttle: 1, braking: false }, 1 / 60, { next: () => 0.5 })
      race = result.state
      const car = requireFixture(race.vehicles[0])
      expect(result.events.some(event => event.type === 'vehicle-recovered')).toBe(false)
      expect(car.grounded).toBe(true)
      // Exclude the separate overpass west of the hill from the height sequence.
      if (car.x < -440 || car.x > 550) continue
      maxStep = Math.max(maxStep, Math.abs(car.z - before.z))
      if ([0, 24, 48].includes(car.z) && levels.at(-1) !== car.z) levels.push(car.z)
      if (reversed ? car.x < -410 : car.x > 525) break
    }
    expect(levels).toEqual([0, 24, 48, 24, 0])
    expect(maxStep).toBeLessThan(4)
  })
})
