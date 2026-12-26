import { describe, expect, it } from 'vitest'
import { WORLD_ELEVATION } from '@/domain/config'
import { createEditorState, reduceEditor } from '@/domain/editor/editorState'
import type { Track, TrackPoint } from '@/domain/model'
import { findJumpTakeoff } from '@/domain/race/jumpTakeoff'
import { stepRace } from '@/domain/race/raceEngine'
import { createRace } from '@/domain/race/raceFactory'
import type { RaceState } from '@/domain/race/raceState'
import { reverseJumpCircuit } from '../fixtures/reverseJumpCircuit'
import { jumpValidationMessage } from '@/domain/track/jumpValidation'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { validateTrack } from '@/domain/track/trackValidation'
import { requireFixture } from '../fixtures/requireFixture'

function geometryInBothDirections(track: Track) {
  const geometry = new TrackGeometryService()
  const forwardTrack = { ...track, start: { ratio: track.start?.ratio ?? 0, reversed: false } }
  return { forward: geometry.get(forwardTrack), reverse: geometry.get(track), geometry }
}

describe('jump ramps on a reverse circuit', () => {
  it('keeps the painted sections and sample order while moving the raised lip to the other end', () => {
    const track = reverseJumpCircuit()
    const { forward, reverse, geometry } = geometryInBothDirections(track)
    const oldLip = requireFixture(forward.path.roadSurface.jumpLips[0])
    const lip = requireFixture(reverse.path.roadSurface.jumpLips[0])
    expect(reverse.path.closed).toBe(true)
    expect(reverse.path.points).toEqual(forward.path.points)
    expect(reverse.path.totalLength).toBe(forward.path.totalLength)
    expect(reverse.start.pathIndex).toBe(forward.start.pathIndex)
    expect(reverse.start.reversed).toBe(true)
    expect(lip).toMatchObject({ runId: oldLip.runId, direction: -1, length: oldLip.length,
      startIndex: oldLip.afterIndex, afterIndex: oldLip.startIndex })
    expect(lip.tangent.x).toBeCloseTo(-oldLip.tangent.x)
    expect(reverse.path.roadSurface.at(lip.startIndex).structureHeight).toBe(0)
    expect(reverse.path.roadSurface.at(lip.afterIndex).structureHeight).toBeCloseTo(WORLD_ELEVATION.levelHeight)
    expect(reverse.path.roadSurface.at(lip.beforeIndex).grade).toBeLessThan(0)
    expect(lip.grade).toBeGreaterThan(0)
    expect(geometry.get(track)).toBe(reverse)
    expect(validateTrack(track, reverse.path.totalLength, reverse.path).ready).toBe(true)
  })

  it('flips every ramp with the editor start control and restores the original geometry on undo', () => {
    const track = reverseJumpCircuit([1, 3])
    const editor = createEditorState(track.points, [], { ratio: 0.55, reversed: false }, track.terrain, track)
    const geometry = new TrackGeometryService()
    const original = geometry.get(editor)
    const reversed = reduceEditor(editor, { type: 'reverse-track-direction' })
    expect(reversed.points).toBe(editor.points)
    const lips = geometry.get(reversed).path.roadSurface.jumpLips
    expect(lips.map(lip => lip.afterIndex)).toEqual(original.path.roadSurface.jumpLips.map(lip => lip.startIndex))
    expect(lips.map(lip => lip.direction)).toEqual([-1, -1])
    expect(geometry.get(reduceEditor(reversed, { type: 'undo' }))).toBe(original)
  })

  it('joins the two painted sections across the closed path seam into one reverse ramp', () => {
    const track = reverseJumpCircuit([2, 3], 3)
    const { reverse } = geometryInBothDirections(track)
    const lip = requireFixture(reverse.path.roadSurface.jumpLips[0])
    expect(reverse.path.roadSurface.jumpLips).toHaveLength(1)
    expect(lip.startIndex).toBeLessThan(lip.afterIndex)
    expect(reverse.path.roadSurface.at(0).structureRunId).toBe(lip.runId)
    expect(reverse.path.roadSurface.at(0).structureHeight).toBeGreaterThan(0)
    expect(reverse.path.roadSurface.at(0).structureHeight).toBeLessThan(lip.height)
    expect(jumpValidationMessage(track, reverse.path)).toBeUndefined()
  })

  it('rechecks the travel-side approach and landing when the same points switch direction', () => {
    const original = reverseJumpCircuit()
    const track = { ...original, points: original.points.map((point, index): TrackPoint =>
      index === 2 ? { ...point, structure: 'overpass' } : point) }
    const forward = { ...track, start: { ratio: 0.55, reversed: false } }
    expect(jumpValidationMessage(forward)).toMatch(/ordinary road approach/)
    expect(jumpValidationMessage(track)).toMatch(/end on ordinary surface road/)
    expect(jumpValidationMessage(forward)).toMatch(/ordinary road approach/)
  })

  it('rejects the reverse grid behind the start and a start inside the low ramp segment', () => {
    const track = reverseJumpCircuit()
    const { reverse } = geometryInBothDirections(track)
    const { path } = reverse
    const lip = requireFixture(path.roadSurface.jumpLips[0])
    const lipDistance = requireFixture(path.points[lip.afterIndex]).distance
    const lowDistance = requireFixture(path.points[lip.startIndex]).distance
    const lowSegment = requireFixture(path.points[lip.startIndex - 1]).distance
    const startRatio = (lipDistance - 20) / path.totalLength
    const insideRamp = (lowDistance + lowSegment) / (2 * path.totalLength)
    expect(jumpValidationMessage({ ...track, start: { ratio: startRatio, reversed: false } })).toBeUndefined()
    expect(jumpValidationMessage({ ...track, start: { ratio: startRatio, reversed: true } })).toMatch(/start grid/)
    expect(jumpValidationMessage({ ...track, start: { ratio: insideRamp, reversed: true } })).toMatch(/start grid/)
  })

  it('preserves the forward profile for a point-to-point route', () => {
    const { points, terrain } = reverseJumpCircuit()
    const path = buildRoadPath(points.slice(0, 7), terrain, undefined, 'point-to-point', true)
    const lip = requireFixture(path.roadSurface.jumpLips[0])
    expect(lip.direction).toBe(1)
    expect(path.roadSurface.at(lip.startIndex).structureHeight).toBe(0)
    expect(path.roadSurface.atSegmentEnd(lip.beforeIndex).structureHeight).toBeCloseTo(WORLD_ELEVATION.levelHeight)
  })

  it('keeps support before the reverse lip and rejects a sweep against race direction', () => {
    const { reverse: { path } } = geometryInBothDirections(reverseJumpCircuit())
    const lip = requireFixture(path.roadSurface.jumpLips[0])
    const onRamp = { x: lip.center.x + 2, y: lip.center.y, grounded: true, pathIndex: lip.afterIndex }
    const receiving = { ...onRamp, x: lip.center.x - 2 }
    expect(path.roadSurface.at(onRamp.pathIndex, onRamp).structureRunId).toBe(lip.runId)
    expect(path.roadSurface.at(receiving.pathIndex, receiving).structureRunId).toBeNull()
    expect(findJumpTakeoff(path, onRamp, { ...receiving, vx: -180, vy: 0 }, lip.runId)?.height)
      .toBeCloseTo(WORLD_ELEVATION.levelHeight)
    expect(findJumpTakeoff(path, receiving, { ...onRamp, vx: 180, vy: 0 }, lip.runId)).toBeUndefined()
  })

  it('climbs, launches once, and lands through the deterministic reverse race tick', () => {
    const { reverse: { path, start } } = geometryInBothDirections(reverseJumpCircuit())
    const lip = requireFixture(path.roadSurface.jumpLips[0])
    const race = createRace({ path, reversed: true, startRatio: start.ratio, playerCar: 'red', difficulty: 'hard', laps: 1 })
    const low = requireFixture(path.points[lip.startIndex])
    const position = { x: low.x + 12, y: 0 }
    let running: RaceState = { ...race, phase: 'running', countdown: 0, vehicles: [{
      ...requireFixture(race.vehicles[0]), ...position, z: 0, pathIndex: lip.startIndex + 2,
      lastRoadContactIndex: lip.startIndex + 2, angle: Math.PI, speed: 180, vx: -180, vy: 0,
    }] }
    let highestGrounded = 0
    let launches = 0
    let landings = 0
    for (let tick = 0; tick < 180 && landings === 0; tick++) {
      const result = stepRace(running, { steering: 0, throttle: 0.5, braking: false }, 1 / 60, { next: () => 0.5 })
      running = result.state
      const car = requireFixture(running.vehicles[0])
      expect(car.bridgeFallSeconds).toBeUndefined()
      expect(result.events.some(event => event.type === 'vehicle-recovered')).toBe(false)
      if (car.grounded) highestGrounded = Math.max(highestGrounded, car.z)
      launches += result.events.filter(event => event.type === 'vehicle-jumped').length
      landings += result.events.filter(event => event.type === 'vehicle-landed' && event.jump).length
    }
    expect(highestGrounded).toBeGreaterThan(WORLD_ELEVATION.levelHeight * 0.75)
    expect(launches).toBe(1)
    expect(landings).toBe(1)
    expect(requireFixture(running.vehicles[0]).grounded).toBe(true)
  })
})
