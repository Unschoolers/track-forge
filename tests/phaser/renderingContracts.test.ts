import { createEffectGraphics } from '../fixtures/visualGraphics'
import { describe, expect, it, vi } from 'vitest'
import { CAR_IDS, asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import {
  buildCurbSegments,
  buildStartLineTiles,
} from '@/phaser/rendering/curbRenderer'
import {
  getVehicleGeometry,
  projectVehicleShadow,
  projectVehicleContactShadow,
  transformVehicleLights,
} from '@/phaser/rendering/vehicleRenderer'
import { createRace } from '@/domain/race/raceFactory'
import {
  EMPTY_TERRAIN,
  paintTerrain,
} from '@/domain/terrain/terrainField'
import { compileTerrainSurface } from '@/domain/terrain/terrainSurface'
import { ROAD_GEOMETRY, WORLD_ELEVATION } from '@/domain/config'
import { VEHICLE_VISUAL_SCALE } from '@/presentation/vehicleArtwork'
import { vehicleBitmapBounds } from '@/presentation/vehicleBitmapArt'
import {
  projectSunShadowOntoTerrain,
  WORLD_LIGHTING,
} from '@/phaser/rendering/lighting'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { BRIDGE_APPROACH_BITMAP_DEPTH, BRIDGE_DECK_BITMAP_DEPTH, ROAD_BITMAP_DEPTH, ROAD_MARKINGS_DEPTH } from '@/phaser/rendering/meadowBitmapRenderer'
import { createDriftCheckpointBatches, createRaceCheckpointBatches, nextCheckpointIndex, renderRoadTransitions, renderRecoveryCheckpoints, updateCheckpointBatches } from '@/phaser/rendering/trackCues'
import { createDriftCourse } from '@/domain/race/driftCourse'
import { circuit, road, sprint } from '@/domain/race/driftLayouts'
import { DriftTrial } from '@/domain/race/driftTrial'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import type { RaceState } from '@/domain/race/raceState'
import { driftSprintInputs } from '../fixtures/driftInputs'
import { terrainChunkVisible } from '@/phaser/rendering/raceTerrainChunks'
import { MAX_RECOVERY_CHECKPOINTS } from '@/domain/track/recoveryCheckpoints'
import { roadGateGeometry, roadGateSpan } from '@/domain/track/trackGeometry'

function shadowRace(id: string) {
  const track = createStarterTrack(asTrackId(id), 1)
  const path = buildRoadPath(track.points, track.terrain)
  const vehicle = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 3 }).vehicles[0]
  if (!vehicle) throw new Error('Missing vehicle fixture')
  return { path, vehicle }
}

function hillSurface() {
  const terrain = paintTerrain(EMPTY_TERRAIN, Array.from({ length: 100 }, (_, index) => ({
    column: index % 10,
    row: Math.floor(index / 10),
  })), 'hill')
  return compileTerrainSurface(terrain, [])
}

function checkpointGraphics() {
  const graphics = {
    ...createEffectGraphics(), setDepth: vi.fn(), clear: vi.fn(), strokeCircle: vi.fn(),
  }
  graphics.setDepth.mockReturnValue(graphics)
  return graphics
}

describe('race rendering contracts', () => {
  it('keeps terrain, structures, vehicles, lamps, effects, and night ordered', () => {
    const orderedDepths = [
      WORLD_RENDER_DEPTH.terrain,
      WORLD_RENDER_DEPTH.road,
      ROAD_BITMAP_DEPTH,
      ROAD_MARKINGS_DEPTH,
      WORLD_RENDER_DEPTH.environmentScenery,
      WORLD_RENDER_DEPTH.scenery,
      WORLD_RENDER_DEPTH.turnSign,
      WORLD_RENDER_DEPTH.structureUnderlay,
      WORLD_RENDER_DEPTH.vehicleShadow,
      WORLD_RENDER_DEPTH.lowerVehicle,
      WORLD_RENDER_DEPTH.tallScenery,
      WORLD_RENDER_DEPTH.structureDeck,
      WORLD_RENDER_DEPTH.structureWall,
      WORLD_RENDER_DEPTH.upperVehicle,
      WORLD_RENDER_DEPTH.lamp,
      WORLD_RENDER_DEPTH.effect,
      WORLD_RENDER_DEPTH.nightBeam,
      WORLD_RENDER_DEPTH.nightLight,
    ]

    for (const [index, depth] of orderedDepths.slice(1).entries()) {
      const previousDepth = orderedDepths[index]
      if (previousDepth === undefined) throw new Error('Missing preceding render depth')
      expect(depth).toBeGreaterThan(previousDepth)
    }
    expect(WORLD_RENDER_DEPTH.scenery + 0.01).toBeLessThan(WORLD_RENDER_DEPTH.structureUnderlay)
    expect(WORLD_RENDER_DEPTH.scenery + 0.01).toBeLessThan(WORLD_RENDER_DEPTH.vehicleShadow)
    expect(WORLD_RENDER_DEPTH.tallScenery + 0.01)
      .toBeLessThan(WORLD_RENDER_DEPTH.structureDeck)
  })

  it('rotates exact light anchors with the vehicle transform', () => {
    const transformed = transformVehicleLights(
      'red',
      { x: 100, y: 50, angle: Math.PI / 2 },
      true,
    )
    const geometry = getVehicleGeometry('red')

    expect(transformed.headlights[0]?.x).toBeCloseTo(
      100 - (geometry.headlights[0]?.y ?? 0) * VEHICLE_VISUAL_SCALE,
    )
    expect(transformed.headlights[0]?.y).toBeCloseTo(
      50 + (geometry.headlights[0]?.x ?? 0) * VEHICLE_VISUAL_SCALE,
    )
    expect(transformed.braking).toBe(true)
  })

  it('retains start-line and street-curb presentation contracts', () => {
    const track = createStarterTrack(asTrackId('rendering'), 1)
    const path = buildRoadPath(track.points, track.terrain)
    expect(buildStartLineTiles(path)).toHaveLength(8)
    expect(buildCurbSegments(path).length).toBeGreaterThan(4)
  })

  it('marks grip and overpass transitions in the road ribbon at day and night', () => {
    const track = createStarterTrack(asTrackId('road-cues'), 1)
    const points = track.points.map((point, index) => index === 4
      ? { ...point, surface: 'dirt' as const }
      : index === 8 || index === 9
        ? { ...point, structure: 'overpass' as const }
        : point)
    const path = buildRoadPath(points, track.terrain)
    const colors: number[] = []
    const lines: number[] = []
    const graphics = {
      lineStyle: (_width: number, color: number) => { colors.push(color) },
      lineBetween: () => { lines.push(1) },
      fillStyle: () => undefined,
      fillCircle: () => undefined,
    }
    renderRoadTransitions(graphics as never, path, false)
    const dayCount = lines.length
    renderRoadTransitions(graphics as never, path, true)

    expect(dayCount).toBeGreaterThan(3)
    expect(lines.length).toBeGreaterThan(dayCount)
    expect(new Set(colors).size).toBeGreaterThan(1)
  })

  it('paints the exact timing gate geometry and preserves the zoom-scaled editor handles', () => {
    const track = createStarterTrack(asTrackId('next-gate-cue'), 1)
    const path = buildRoadPath(track.points, track.terrain)
    const gateIndex = 12.5
    const gate = roadGateGeometry(path, gateIndex)
    if (!gate) throw new Error('Missing timing gate geometry')
    const { center, tangent } = gate
    const span = roadGateSpan(path, gateIndex, ROAD_GEOMETRY.checkpointHalfWidth)
    const endpoints = [center.x - tangent.y * span.min, center.y + tangent.x * span.min,
      center.x - tangent.y * span.max, center.y + tangent.x * span.max]

    const race = checkpointGraphics()
    renderRecoveryCheckpoints(race as never, path, [gateIndex], undefined, gateIndex)
    // The strip footprint and thin timing stripe lie on the same gate plane.
    expect(race.lineBetween.mock.calls).toEqual([endpoints, endpoints])
    expect(race.fillCircle).toHaveBeenCalledTimes(4)
    expect(race.strokeCircle).not.toHaveBeenCalled()

    const editor = checkpointGraphics()
    renderRecoveryCheckpoints(editor as never, path, [gateIndex], 2)
    expect(editor.lineBetween.mock.calls).toEqual([endpoints])
    expect(editor.lineStyle.mock.calls.map(([width]) => width)).toEqual([3, 1])
    expect(editor.strokeCircle).toHaveBeenCalledWith(center.x, center.y, 4)
    expect(editor.fillCircle).toHaveBeenLastCalledWith(center.x, center.y, 1.75)
  })

  it('keeps independently culled checkpoint geometry and redraws only on active changes', () => {
    const track = createStarterTrack(asTrackId('checkpoint-batches'), 1)
    const path = buildRoadPath(track.points, track.terrain)
    const objects: ReturnType<typeof checkpointGraphics>[] = []
    const scene = { add: { graphics: () => {
      const graphics = checkpointGraphics()
      objects.push(graphics)
      return graphics
    } } }
    const batches = createRaceCheckpointBatches(scene as never, path, [-1, 4, 12], 12)
    expect(batches.map(batch => batch.index)).toEqual([4, 12])
    const first = batches[0]
    const graphics = objects[0]
    const second = objects[1]
    if (!first || !graphics || !second) throw new Error('Missing checkpoint batches')
    const inactiveLine = [1.35, 0x58c7de, .47]
    const activeLine = [2.2, 0x91f2ff, .94]
    expect(graphics.lineStyle).toHaveBeenLastCalledWith(...inactiveLine)
    expect(second.lineStyle).toHaveBeenLastCalledWith(...activeLine)
    const bounds = first.bounds
    const offscreen = { left: bounds.right + 100, right: bounds.right + 200, top: bounds.top, bottom: bounds.bottom }
    expect(terrainChunkVisible(bounds, offscreen)).toBe(false)
    first.setActive(false)
    expect(graphics.clear).not.toHaveBeenCalled()
    first.setActive(true)
    expect(graphics.clear).toHaveBeenCalledOnce()
    expect(graphics.lineStyle).toHaveBeenLastCalledWith(...activeLine)
    for (const [x, y, radius] of graphics.fillCircle.mock.calls.slice(-4)) {
      expect(bounds.left).toBeLessThanOrEqual(x - radius)
      expect(bounds.right).toBeGreaterThanOrEqual(x + radius)
      expect(bounds.top).toBeLessThanOrEqual(y - radius)
      expect(bounds.bottom).toBeGreaterThanOrEqual(y + radius)
    }
    expect(terrainChunkVisible(bounds, bounds)).toBe(true)
    first.setActive(true)
    expect(graphics.clear).toHaveBeenCalledOnce()
    first.setActive(false)
    expect(graphics.clear).toHaveBeenCalledTimes(2)
    expect(graphics.lineStyle).toHaveBeenLastCalledWith(...inactiveLine)
    expect(second.clear).not.toHaveBeenCalled()
    expect(createRaceCheckpointBatches(scene as never, path, Array(MAX_RECOVERY_CHECKPOINTS + 1).fill(4)))
      .toHaveLength(MAX_RECOVERY_CHECKPOINTS)
  })

  it('uses the actual Drift checkpoint planes and toggles only the changing batches', () => {
    const course = createDriftCourse(road(circuit), circuit.laps, true)
    const objects: ReturnType<typeof checkpointGraphics>[] = []
    const scene = { add: { graphics: () => {
      const graphics = checkpointGraphics()
      objects.push(graphics)
      return graphics
    } } }
    const race = { phase: 'running' as const }
    const next = (nextSector: number) => nextCheckpointIndex(race, { nextSector, finishedAt: null }, course)
    const batches = createDriftCheckpointBatches(scene as never, course, next(1))
    expect(batches.map(batch => batch.index)).toEqual([1, 2, 3])
    for (const [i, batch] of batches.entries()) {
      const gate = course.gates[batch.index]
      const graphics = objects[i]
      if (!gate || !graphics) throw new Error('Missing Drift checkpoint geometry')
      const endpoints = [gate.left.x, gate.left.y, gate.right.x, gate.right.y]
      expect(graphics.lineBetween.mock.calls).toEqual([endpoints, endpoints])
      expect(graphics.setDepth).toHaveBeenCalledWith(ROAD_MARKINGS_DEPTH + .1)
    }
    const activeLine = [2.2, 0x91f2ff, .94]
    const inactiveLine = [1.35, 0x58c7de, .47]
    let active = next(1)
    const updates = batches.map(batch => vi.spyOn(batch, 'setActive'))
    const update = (sector: number) => { active = updateCheckpointBatches(batches, active, next(sector)) }
    expect(objects[0]?.lineStyle).toHaveBeenLastCalledWith(...activeLine)
    expect(objects[1]?.lineStyle).toHaveBeenLastCalledWith(...inactiveLine)
    update(1)
    for (const spy of updates) expect(spy).not.toHaveBeenCalled()
    expect(objects[0]?.clear).not.toHaveBeenCalled()
    update(2)
    expect(objects[0]?.lineStyle).toHaveBeenLastCalledWith(...inactiveLine)
    expect(objects[1]?.lineStyle).toHaveBeenLastCalledWith(...activeLine)
    expect(objects[2]?.clear).not.toHaveBeenCalled()
    update(3)
    expect(objects[2]?.lineStyle).toHaveBeenLastCalledWith(...activeLine)
    update(4)
    expect(objects[2]?.lineStyle).toHaveBeenLastCalledWith(...inactiveLine)
    update(5)
    expect(objects[0]?.lineStyle).toHaveBeenLastCalledWith(...activeLine)
  })

  it('follows the authoritative Drift step through a checkpoint, recovery and a fresh countdown', () => {
    const trial = new DriftTrial(sprint.seconds)
    const initial = createRace({ path: road(sprint), playerCar: 'blue', difficulty: 'normal', laps: 1 })
    let state: RaceState = { ...trial.initialize(initial), phase: 'running', countdown: 0 }
    const stripe = (race: RaceState) => nextCheckpointIndex(race, race.vehicles[0], trial.read().course)
    expect(stripe(state)).toBe(1)
    for (const [ticks, steering, brakingTicks] of driftSprintInputs) {
      for (let tick = 0; tick < ticks && trial.read().progress.gate === 0; tick++) {
        state = trial.step(state, { steering, throttle: 1, braking: tick < brakingTicks }, RACE_TICK_SECONDS, { next: () => .5 }).state
      }
      if (trial.read().progress.gate > 0) break
    }
    expect(trial.read().progress.gate).toBe(1)
    expect(stripe(state)).toBe(2)
    expect(stripe(trial.recover(state))).toBe(2)
    expect(stripe(trial.initialize(initial))).toBe(1)
  })

  it('does not reopen checkpoints after a finish or DNF and preserves regular Race timing gates', () => {
    const course = createDriftCourse(road(sprint), sprint.laps)
    const race = { phase: 'running' as const, timingGates: [100, 200] }
    const player = { nextSector: 2, finishedAt: null }
    expect(nextCheckpointIndex(race, { ...player, nextSector: 5, finishedAt: 10 }, course)).toBeUndefined()
    expect(nextCheckpointIndex({ phase: 'finished' }, player, course)).toBeUndefined()
    expect(nextCheckpointIndex(race, player)).toBe(200)
    expect(nextCheckpointIndex(race, undefined, course)).toBeUndefined()
  })

  it('paints gates above their road section, including both zero-height bridge feet', () => {
    const path = buildRoadPath([
      { x: -120, y: -100, surface: 'street' }, { x: 120, y: 100, surface: 'street' },
      { x: -120, y: 100, surface: 'street', structure: 'overpass' }, { x: 120, y: -100, surface: 'street' },
      { x: -120, y: -100, surface: 'street' },
    ], EMPTY_TERRAIN)
    const crossing = path.crossings.find(item => item.upperPathIndex !== null)
    const foot = path.points.findIndex(point => point.structure === 'overpass')
    const exitFoot = path.points.findIndex((point, index) => index > foot && point.structure !== 'overpass')
    if (!crossing || crossing.upperPathIndex === null || foot < 0 || exitFoot < 0) throw new Error('Missing bridge crossing fixture')
    const rampIndex = foot + .5
    const ramp = roadGateGeometry(path, rampIndex)
    if (!ramp) throw new Error('Missing fractional approach fixture')
    expect(path.roadSurface.at(foot).structureHeight).toBe(0)
    expect(path.roadSurface.at(exitFoot).structureHeight).toBe(0)
    expect(path.roadSurface.at(foot, ramp.center).structureHeight).toBeGreaterThan(0)

    const depths: number[] = []
    const scene = { add: { graphics: () => {
      const graphics = checkpointGraphics()
      graphics.setDepth.mockImplementation((depth: number) => { depths.push(depth); return graphics })
      return graphics
    } } }
    const lower = crossing.upperPathIndex === crossing.firstPathIndex ? crossing.secondPathIndex : crossing.firstPathIndex
    createRaceCheckpointBatches(scene as never, path, [lower + .5, crossing.upperPathIndex + .5, rampIndex, foot, exitFoot])
    const [ground, deck, ...approaches] = depths
    expect(ground).toBeGreaterThan(ROAD_MARKINGS_DEPTH)
    expect(ground).toBeLessThan(WORLD_RENDER_DEPTH.structureUnderlay)
    expect(deck).toBeGreaterThan(BRIDGE_DECK_BITMAP_DEPTH)
    expect(deck).toBeLessThan(WORLD_RENDER_DEPTH.structureWall)
    expect(approaches).toHaveLength(3)
    for (const depth of approaches) {
      expect(depth).toBeGreaterThan(BRIDGE_APPROACH_BITMAP_DEPTH)
      expect(depth).toBeLessThan(WORLD_RENDER_DEPTH.vehicleShadow)
    }
  })

  it('separates and softens a vehicle shadow as airborne clearance increases', () => {
    const { path, vehicle } = shadowRace('shadow')

    const terrainSurface = path.terrainSurface
    const ground = projectVehicleShadow(
      { ...vehicle, z: 0 },
      terrainSurface,
      false,
    )
    const lowFlight = projectVehicleShadow(
      { ...vehicle, z: 10, grounded: false },
      terrainSurface,
      false,
    )
    const airborne = projectVehicleShadow(
      { ...vehicle, z: 18, grounded: false },
      terrainSurface,
      false,
    )
    if (!ground || !lowFlight || !airborne) {
      throw new Error('Expected day shadows')
    }
    const distance = (shadow: typeof ground) =>
      Math.hypot(
        shadow.center.x - vehicle.x,
        shadow.center.y - vehicle.y,
      )

    expect(distance(lowFlight)).toBeGreaterThan(distance(ground) + 10)
    expect(distance(airborne)).toBeGreaterThan(distance(lowFlight))
    expect(airborne.alpha).toBeLessThan(ground.alpha)
    expect(airborne.width).toBeGreaterThan(ground.width)
    expect(distance(ground)).toBeGreaterThan(0)
    expect(distance(ground)).toBeLessThan(4)
    const contactShadow = projectVehicleContactShadow({ ...vehicle, z: 0, grounded: true })
    expect(contactShadow?.width).toBeGreaterThanOrEqual(vehicleBitmapBounds('blue').height * VEHICLE_VISUAL_SCALE)
    expect(projectVehicleContactShadow({ ...vehicle, z: 18, grounded: false })).toBeNull()
    const contact = projectVehicleShadow({ ...vehicle, z: 0 }, terrainSurface, true)
    expect(contact?.center).toEqual({ x: vehicle.x, y: vehicle.y })
    expect(contact?.alpha).toBeGreaterThan(0)
    expect(contact?.alpha).toBeLessThan(ground.alpha)
  })

  it.each(CAR_IDS)('casts a visible grounded shadow for %s independent of heading', (car) => {
    const terrain = compileTerrainSurface(EMPTY_TERRAIN, [])
    const bounds = vehicleBitmapBounds(car)
    const pose = { car, x: 0, y: 0, z: 0, angle: 0, grounded: true }
    const shadow = projectVehicleShadow(pose, terrain, false, 0)
    const turned = projectVehicleShadow({ ...pose, angle: Math.PI / 2 }, terrain, false, 0)
    if (!shadow || !turned) throw new Error('Expected day shadows')
    const offset = Math.hypot(shadow.center.x, shadow.center.y)
    expect(offset).toBeGreaterThan(2)
    expect(offset).toBeLessThan(4)
    expect(shadow.center.x / shadow.center.y).toBeCloseTo(
      WORLD_LIGHTING.sunShadowDirection.x / WORLD_LIGHTING.sunShadowDirection.y,
    )
    expect(turned.center).toEqual(shadow.center)
    expect(turned.angle).toBe(Math.PI / 2)
    const contact = projectVehicleContactShadow(pose)
    if (!contact) throw new Error('Expected grounded contact shadow')
    expect(Math.hypot(contact.center.x, contact.center.y)).toBeLessThan(2)
    expect(contact.width).toBeGreaterThanOrEqual(bounds.height * VEHICLE_VISUAL_SCALE)
    expect(contact.length).toBeGreaterThanOrEqual(bounds.width * VEHICLE_VISUAL_SCALE)
    expect(shadow.alpha).toBeGreaterThan(0.15)
    expect(shadow.alpha).toBeLessThan(0.3)
    expect(contact.alpha).toBeGreaterThan(0.15)
  })

  it('projects hill shadows from clearance above the local terrain', () => {
    const { vehicle } = shadowRace('hill-shadow')

    const terrainSurface = hillSurface()
    const position = { x: 160, y: 160 }
    const grounded = projectVehicleShadow(
      { ...vehicle, ...position, z: 24 },
      terrainSurface,
      false,
    )
    const lowFlight = projectVehicleShadow(
      { ...vehicle, ...position, z: 48, grounded: false },
      terrainSurface,
      false,
    )
    const airborne = projectVehicleShadow(
      { ...vehicle, ...position, z: 60, grounded: false },
      terrainSurface,
      false,
    )
    if (!grounded || !lowFlight || !airborne) {
      throw new Error('Expected day shadows')
    }
    const distance = (shadow: typeof grounded) =>
      Math.hypot(shadow.center.x - position.x, shadow.center.y - position.y)

    expect(distance(grounded)).toBeGreaterThan(0)
    expect(distance(grounded)).toBeLessThan(4)
    expect(distance(lowFlight)).toBeGreaterThan(distance(grounded) + 20)
    expect(distance(airborne)).toBeGreaterThan(distance(lowFlight))
    const deckShadow = projectVehicleShadow({ ...vehicle, ...position, z: 48, grounded: true }, terrainSurface, false, 48)
    expect(deckShadow?.center).toEqual(grounded.center)
  })

  it('projects absolute structure height onto the local receiving terrain', () => {
    const terrainSurface = hillSurface()
    const position = { x: 160, y: 160 }
    const projection = projectSunShadowOntoTerrain(
      position,
      WORLD_ELEVATION.levelHeight * 2,
      terrainSurface,
    )

    expect(projection.terrainHeight).toBe(WORLD_ELEVATION.levelHeight)
    expect(projection.clearance).toBeCloseTo(
      WORLD_ELEVATION.levelHeight,
      5,
    )
    expect(
      Math.hypot(
        projection.point.x - position.x,
        projection.point.y - position.y,
      ),
    ).toBeCloseTo(
      WORLD_ELEVATION.levelHeight *
        WORLD_LIGHTING.shadowLengthPerHeight *
        Math.hypot(
          WORLD_LIGHTING.sunShadowDirection.x,
          WORLD_LIGHTING.sunShadowDirection.y,
        ),
      3,
    )
  })
})
