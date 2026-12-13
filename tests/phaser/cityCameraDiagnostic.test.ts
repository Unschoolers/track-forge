import { requireFixture } from '../fixtures/requireFixture'
import { readFileSync } from 'node:fs'
import { assert, expect, it } from 'vitest'
import { createRace } from '@/domain/race/raceFactory'
import { stepRace } from '@/domain/race/raceEngine'
import type { RaceState } from '@/domain/race/raceState'
import { decodeTrack } from '@/domain/track/trackCodec'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { buildBridgePresentation, getBridgeDeckOcclusion, type BridgePolygonPrimitive } from '@/phaser/rendering/bridgeRenderer'
import { isVehicleAboveStructures } from '@/phaser/rendering/vehicleRenderer'

function contains(point: { x: number; y: number }, polygon: readonly { x: number; y: number }[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = requireFixture(polygon[i])
    const b = requireFixture(polygon[j])
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside
  }
  return inside
}

function cityHarborGeometry() {
  const raw = JSON.parse(readFileSync('tests/fixtures/cityHarbor.trackforge.json', 'utf8'))
  return buildTrackGeometry(requireFixture(decodeTrack(raw.track, 1)))
}

it('keeps the road height and grade continuous at each City Harbor ramp entrance', () => {
  const { path } = cityHarborGeometry()
  const { points, roadSurface } = path
  let approachCount = 0
  for (const direction of [1, -1]) {
    for (let index = 0; index < points.length; index++) {
      if (roadSurface.at(index).structureRunId === null ||
          roadSurface.at(index - direction).structureRunId !== null) continue
      approachCount++
      for (let offset = -2; offset <= 9; offset++) {
        const first = (index + offset * direction + points.length) % points.length
        const second = (first + direction + points.length) % points.length
        const start = points[first]
        const end = points[second]
        assert(start && end, 'Missing City Harbor ramp samples')
        const midpoint = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
        const before = roadSurface.at(first, midpoint)
        const after = roadSurface.at(second, midpoint)
        expect(after.height).toBeCloseTo(before.height, 6)
        expect(after.grade).toBeCloseTo(before.grade, 6)
      }
    }
  }
  expect(approachCount).toBe(4)
})

it('marks the player through City Harbor decks without marking supported ramp traffic', () => {
  const geometry = cityHarborGeometry()
  const path = geometry.path
  const presentation = buildBridgePresentation(geometry)
  const decks = presentation.filter((primitive): primitive is BridgePolygonPrimitive => primitive.kind === 'edge')
  const covered = getBridgeDeckOcclusion(geometry)
  expect(buildBridgePresentation(geometry)).toBe(presentation)
  const base = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 2 })
  const p = requireFixture(path.points[150])
  const q = requireFixture(path.points[151])
  const angle = Math.atan2(q.y - p.y, q.x - p.x)
  let race: RaceState = { ...base, phase: 'running', vehicles: [{ ...requireFixture(base.vehicles[0]), x: p.x, y: p.y, z: 0, pathIndex: 150, structureRunId: null, angle, vx: 170 * Math.cos(angle), vy: 170 * Math.sin(angle), speed: 170 }] }
  let hiddenFrames = 0
  for (let frame = 0; frame < 900; frame++) {
    const vehicle = requireFixture(race.vehicles[0])
    const aim = requireFixture(path.points[(vehicle.pathIndex + 7) % path.points.length])
    const delta = Math.atan2(aim.y - vehicle.y, aim.x - vehicle.x) - vehicle.angle
    const steering = Math.max(-1, Math.min(1, Math.atan2(Math.sin(delta), Math.cos(delta)) * 4))
    race = stepRace(race, { steering, throttle: 0.8, braking: false }, 1 / 60, { next: () => 0.5 }).state
    const player = requireFixture(race.vehicles[0])
    if (!isVehicleAboveStructures(player, path) && decks.some((deck) => deck.deckHeight > player.z + 2 && contains(player, deck.polygon))) {
      hiddenFrames++
      expect(covered(player)).toBe(true)
    }
  }
  expect(hiddenFrames).toBeGreaterThan(10)
  for (let i = 0; i < path.points.length; i++) {
    const point = requireFixture(path.points[i])
    const road = path.roadSurface.at(i, point)
    if (road.structureHeight > 0.005 && road.structureHeight < 24) {
      expect(covered({ ...point, z: road.height })).toBe(false)
    }
  }
})
