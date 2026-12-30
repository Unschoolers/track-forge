import { manualSceneryCover } from '@/phaser/rendering/sceneryCover'
import { RecordingVehicleShadows } from '../fixtures/recordingVehicleShadows'
import { requireFixture } from '../fixtures/requireFixture'
import { describe, expect, it, vi } from 'vitest'
import { CAR_IDS, asTrackId, type Track, type Vector2 } from '@/domain/model'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { buildBridgePresentation, getBridgeDeckOcclusion, renderBridgeDeck, type BridgePolygonPrimitive } from '@/phaser/rendering/bridgeRenderer'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createRace } from '@/domain/race/raceFactory'
import { captureRaceSnapshot } from '@/domain/race/raceSnapshot'
import type { RaceState } from '@/domain/race/raceState'
import { getVehicleStepContext } from '@/domain/race/trackContext'
import { RaceScene } from '@/phaser/scenes/RaceScene'
import { isVehicleAboveStructures, renderVehicles, renderVehicleShadows, projectVehicleShadow, projectVehicleContactShadow, elevationVisualScale, vehicleScaleOnPath, renderGhostVehicle, renderNearbyVehicle, transformVehicleLights } from '@/phaser/rendering/vehicleRenderer'
import { VEHICLE_VISUAL_SCALE, vehiclePaintColor } from '@/presentation/vehicleArtwork'
import { TOPPER_COLORS } from '@/application/multiplayer/playerIdentity'
import type { VehicleShadow } from '@/phaser/rendering/vehicleRenderer'
import type { VehicleBodyPainter } from '@/phaser/rendering/vehicleSpriteRenderer'

vi.mock('phaser', () => ({ default: { Scene: class {} } }))

const track: Track = {
	id: asTrackId('ramp-visibility'),
	name: 'Ramp visibility',
	version: 8,
	points: [
		{ x: -300, y: 0, surface: 'street' },
		{ x: 0, y: 0, surface: 'street', structure: 'overpass' },
		{ x: 400, y: 0, surface: 'street' },
		{ x: 400, y: 300, surface: 'street' },
		{ x: -300, y: 300, surface: 'street' },
		{ x: -300, y: 0, surface: 'street' },
	],
	trees: [],
	terrain: EMPTY_TERRAIN,
	lighting: 'day',
	createdAt: 1,
	updatedAt: 1,
}

// The player's cosmetic topper has its own scale transform; record car paint separately.
const BODY_PAINT_COLORS = new Set(CAR_IDS.map(car => vehiclePaintColor(car, 'body')))

class Graphics {
	readonly depth = 5
	readonly fillColors: number[] = []
	readonly fillOpacities: number[] = []
	readonly bodies: { x: number; y: number }[] = []
	readonly scales: { x: number; y: number }[] = []
	readonly outlines: { x: number; y: number }[] = []
	private position = { x: 0, y: 0 }
	private strokeWidth = 0
	strokes = 0
	clear() {
		this.bodies.length = 0
		this.fillColors.length = 0
		this.fillOpacities.length = 0
		this.scales.length = 0
		this.outlines.length = 0
		this.strokes = 0
	}
	translateCanvas(x: number, y: number) {
		this.position = { x, y }
	}
	save() {}
	restore() {}
	rotateCanvas() {}
	// Scaling is not evidence of a vehicle: the topper scales independently.
	scaleCanvas(x: number, y: number) {
		this.scales.push({ x, y })
	}
	fillStyle(color: number, opacity = 1) {
		this.fillColors.push(color)
		this.fillOpacities.push(opacity)
		if (BODY_PAINT_COLORS.has(color)) this.bodies.push({ ...this.position })
	}
	beginPath() {}
	moveTo() {}
	lineTo() {}
	closePath() {}
	fillPath() {}
	lineStyle(width: number) { this.strokeWidth = width }
	strokePath() {
		this.strokes++
		if (this.strokeWidth === 4) this.outlines.push({ ...this.position })
	}
	fillCircle() {}
	fillRect() {}
}

it('limits manual scenery outlines to the scaled cores of tall props and trees', () => {
  const covers = manualSceneryCover({ environmentId: 'cityscape',
    trees: [{ x: -12, y: 12, scale: .5 }],
    scenery: [{ kind: 'city-house', x: 350, y: 0 }, { kind: 'city-trash-bin', x: 550, y: 0 }],
  })
  expect(covers?.({ x: 0, y: 12 })).toBe(true)
  expect(covers?.({ x: 15, y: 12 })).toBe(false)
  expect(covers?.({ x: 350, y: 0 })).toBe(true)
  expect(covers?.({ x: 550, y: 0 })).toBe(false)
  expect(manualSceneryCover({ trees: [] })).toBeUndefined()
})

describe('ramp vehicle rendering', () => {
  it('draws both ramp entrances below ground-level cars and leaves the deck above them', () => {
    const geometry = buildTrackGeometry(track)
    const decks = buildBridgePresentation(geometry).filter(
      (primitive): primitive is BridgePolygonPrimitive => primitive.kind === 'edge',
    )
    const approaches = decks.filter(({ deckHeights }) => Math.max(...deckHeights) <= 2)
    const deck = requireFixture(decks.find(({ deckHeights }) => Math.min(...deckHeights) === 24))
    expect(approaches.length).toBeGreaterThan(2)

    function recordFills() {
      const fills: Vector2[][] = []
      let points: Vector2[] = []
      const addPoint = (x: number, y: number) => points.push({ x, y })
      return {
        fills,
        graphics: {
          beginPath() { points = [] },
          moveTo: addPoint,
          lineTo: addPoint,
          closePath() {},
          fillPath() { fills.push(points) },
          fillStyle() {},
          lineStyle() {},
          lineBetween() {},
        },
      }
    }
    const upper = recordFills()
    const lower = recordFills()
    renderBridgeDeck(upper.graphics as never, geometry, false, { shadowMode: 'terrain', rampApproachGraphics: lower.graphics as never })
    for (const approach of approaches) {
      expect(lower.fills).toContainEqual(approach.polygon)
      expect(upper.fills).not.toContainEqual(approach.polygon)
    }
    expect(upper.fills).toContainEqual(deck.polygon)
    expect(lower.fills).not.toContainEqual(deck.polygon)
  })

  it('retains a known ramp deck layer during a crossing lookup and slight suspension drop', () => {
    const path = buildRoadPath(track.points, track.terrain)
    const race = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1 })
    const index = path.points.findIndex((point, i) =>
      path.roadSurface.at(i, point).structureHeight > 16 &&
      path.roadSurface.at(i, point).structureHeight < 24)
    expect(index).toBeGreaterThan(0)
    const point = requireFixture(path.points[index])
    const surface = path.roadSurface.at(index, point)
    const car = {
      ...requireFixture(race.vehicles[0]),
      x: point.x,
      y: point.y,
      z: surface.height - 1,
      pathIndex: index,
      structureRunId: surface.structureRunId,
    }
    const pose = requireFixture(captureRaceSnapshot({ ...race, vehicles: [car] }).vehicles[0])
    expect(isVehicleAboveStructures(pose, path)).toBe(true)
    expect(isVehicleAboveStructures({
      ...pose, z: 0, structureRunId: null,
    }, path)).toBe(false)

    const graphics = new Graphics()
    renderVehicles(graphics as never, [car], path)
    expect(graphics.bodies).toEqual([{ x: car.x, y: car.y }])
    const scale = elevationVisualScale(car.z)
    expect(graphics.scales).toEqual([{ x: scale, y: scale }])

    // The production bitmap path must use the same position/scale and avoid
    // redrawing the vector body when the sprite successfully paints.
    graphics.clear()
    const draw = vi.fn(() => true)
    renderVehicles(graphics as never, [{ ...car, braking: false }], path, { draw })
    expect(draw).toHaveBeenCalledWith(car.car, car.x, car.y, { angle: car.angle, scaleX: scale, scaleY: scale, depth: graphics.depth })
    expect(graphics.bodies).toEqual([])

  })

	it.each([false, true])(
		'draws all cars above every supported ramp sample (reverse=%s)',
		(reversed) => {
			const path = buildRoadPath(track.points, track.terrain)
			const base = createRace({
				path,
				playerCar: 'blue',
				difficulty: 'normal',
				laps: 2,
				reversed,
			})
			const upper = new Graphics()
			const lower = new Graphics()
			const vehicleShadows = new RecordingVehicleShadows()
			const scene = {
    renderGroundPresentation() {},
					snapshot: { preferences: {} },
				controller: { snapshot: () => ({ preferences: { lighting: 'day' } }) },
				controls: {
					consumeBoostRequest: () => false,
					snapshot: () => ({ steering: 0, throttle: 1, braking: false }),
				},
				vehicleGraphics: lower,
				upperVehicleGraphics: upper,
				vehicleShadows,
				effectGraphics: new Graphics(),
				raceEffectLayers: [{}, { raised: true }],
				lowerRaceEffects: new Graphics(),
				upperRaceEffects: new Graphics(),
				game: { loop: { rawDelta: 16 } },
				raceSession: { advance() {}, snapshot: () => ({ state: current }) },
			}
			Object.setPrototypeOf(scene, RaceScene.prototype)
			let current = { ...base, phase: 'running' as const }
			let lowRampSamples = 0
			for (const [index, point] of path.points.entries()) {
				const road = path.roadSurface.at(index, point)
				if (road.structureRunId === null || road.structureHeight <= 0.005)
					continue
				if (road.structureHeight < 10.8) lowRampSamples++
				current = {
					...current,
					vehicles: base.vehicles.map((vehicle) => ({
						...vehicle,
						x: point.x,
						y: point.y,
						z: road.height,
						pathIndex: index,
						structureRunId: road.structureRunId,
					})),
				}
				expect(
					getVehicleStepContext(path, requireFixture(current.vehicles[0])).onRoad,
				).toBe(true)
				RaceScene.prototype.update.call(scene as never, 0, 16)
				expect(
					upper.bodies,
					`ramp index ${index}, height ${road.height}`,
				).toHaveLength(4)
				expect(lower.bodies).toHaveLength(0)
				expect(vehicleShadows.calls).toHaveLength(8)
				expect(vehicleShadows.calls.every(({ raised }) => raised)).toBe(true)
				for (const [index, { shadow }] of vehicleShadows.calls.entries()) {
					const offset = Math.hypot(shadow.center.x - point.x, shadow.center.y - point.y)
					if (index % 2 === 0) expect(offset).toBeGreaterThan(2)
					expect(offset).toBeLessThan(4)
				}
			}
			expect(lowRampSamples).toBeGreaterThan(4)
		},
	)


  it('keeps the player body on top of overlapping rivals on an elevated deck', () => {
    const path = buildRoadPath(track.points, track.terrain)
    const base = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 2 })
    const index = path.points.findIndex((point, i) =>
      point.structure === 'overpass' &&
      path.roadSurface.at(i).structureHeight > 23.99 &&
      path.roadSurface.at(i + 1).structureHeight > 23.99)
    expect(index).toBeGreaterThan(0)
    const point = requireFixture(path.points[index])
    const surface = path.roadSurface.at(index)
    const upper = new Graphics()
    const lower = new Graphics()
    const vehicleShadows = new RecordingVehicleShadows()
    const vehicles = base.vehicles.map((vehicle, i) => ({
      ...vehicle,
      x: point.x + i,
      y: point.y,
      z: surface.height,
      pathIndex: index,
      structureRunId: surface.structureRunId,
    }))
    const state = { ...base, phase: 'running' as const, vehicles }
    const scene = {
      renderGroundPresentation() {},
      snapshot: { preferences: {} },
      controller: { snapshot: () => ({ preferences: { lighting: 'day' } }) },
      controls: { consumeBoostRequest: () => false, snapshot: () => ({ steering: 0, throttle: 1, braking: false }) },
      vehicleGraphics: lower,
      upperVehicleGraphics: upper,
      vehicleShadows,
      effectGraphics: new Graphics(),
      raceEffectLayers: [{}, { raised: true }],
      lowerRaceEffects: new Graphics(),
      upperRaceEffects: new Graphics(),
      game: { loop: { rawDelta: 16 } },
      raceSession: { advance() {}, snapshot: () => ({ state }) },
    }
    Object.setPrototypeOf(scene, RaceScene.prototype)
    RaceScene.prototype.update.call(scene as never, 0, 16)
    expect(lower.bodies).toEqual([])
    expect(upper.bodies).toEqual([
      { x: point.x + 1, y: point.y },
      { x: point.x + 2, y: point.y },
      { x: point.x + 3, y: point.y },
      { x: point.x, y: point.y },
    ])
  })

  it('wires active flames to the selected topper color on the player vehicle layer', () => {
    const path = buildRoadPath(track.points, track.terrain)
    const base = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1 })
    const ground = requireFixture(path.points[0])
    const deckIndex = path.points.findIndex((point, index) =>
      path.roadSurface.at(index, point).structureHeight > 23,
    )
    const deck = requireFixture(path.points[deckIndex])
    const deckSupport = path.roadSurface.at(deckIndex, deck)
    const activePlayer = {
      ...requireFixture(base.vehicles.find(({ player }) => player)),
      driftBoost: { charge: 0, phase: 'active' as const, remainingTicks: 30 },
    }
    let current: RaceState = {
      ...base,
      phase: 'running' as const,
      vehicles: base.vehicles.map((vehicle) => vehicle.player
        ? { ...activePlayer, x: ground.x, y: ground.y, z: 0, pathIndex: 0, grounded: true, structureRunId: null }
        : vehicle),
    }
    const lower = new Graphics()
    const upper = new Graphics()
    const vehicleShadows = new RecordingVehicleShadows()
    const drawTopper = vi.fn()
    const scene = {
      topperSprites: { beginFrame() {}, endFrame() {}, draw: drawTopper },
      renderGroundPresentation() {},
      snapshot: { preferences: {} },
      controller: { snapshot: () => ({ paused: false, currentTrack: track, preferences: {
        lighting: 'day', pedalMode: 'auto', playerIdentity: { icon: 'star', color: 'violet' },
      } }) },
      controls: { consumeBoostRequest: () => false, snapshot: () => ({ steering: 0, throttle: 1, braking: false }) },
      vehicleGraphics: lower,
      upperVehicleGraphics: upper,
      vehicleShadows,
      effectGraphics: new Graphics(),
      raceEffectLayers: [{}, { raised: true }],
      lowerRaceEffects: new Graphics(),
      upperRaceEffects: new Graphics(),
      game: { loop: { rawDelta: 16 } },
      raceSession: { advance() {}, snapshot: () => ({ state: current, setup: { mode: 'boost-practice', lighting: 'day' } }) },
    }
    Object.setPrototypeOf(scene, RaceScene.prototype)
    const draw = () => RaceScene.prototype.update.call(scene as never, 48, 16)

    draw()
    expect(lower.fillColors).toContain(TOPPER_COLORS.violet)
    expect(upper.fillColors).not.toContain(TOPPER_COLORS.violet)
    expect(drawTopper).toHaveBeenLastCalledWith(lower, expect.objectContaining({ player: true }),
      vehicleScaleOnPath(requireFixture(current.vehicles.find(v => v.player)), path), expect.any(Number), { icon: 'star', color: 'violet' })

    current = {
      ...current,
      vehicles: current.vehicles.map((vehicle) => vehicle.player
        ? { ...vehicle, x: deck.x, y: deck.y, z: deckSupport.height, pathIndex: deckIndex,
          structureRunId: deckSupport.structureRunId }
        : vehicle),
    }
    draw()
    expect(lower.fillColors).not.toContain(TOPPER_COLORS.violet)
    expect(upper.fillColors).toContain(TOPPER_COLORS.violet)
    expect(drawTopper).toHaveBeenLastCalledWith(upper, expect.objectContaining({ player: true }),
      vehicleScaleOnPath(requireFixture(current.vehicles.find(v => v.player)), path), expect.any(Number), { icon: 'star', color: 'violet' })

    current = {
      ...current,
      vehicles: current.vehicles.map((vehicle) => vehicle.player
        ? { ...vehicle, driftBoost: { charge: 0, phase: 'returning' as const, remainingTicks: 30 } }
        : vehicle),
    }
    draw()
    expect(upper.fillColors).not.toContain(TOPPER_COLORS.violet)
    expect(drawTopper).toHaveBeenLastCalledWith(upper, expect.objectContaining({ player: true }),
      vehicleScaleOnPath(requireFixture(current.vehicles.find(v => v.player)), path), expect.any(Number), { icon: 'star', color: 'violet' })
  })

	it('draws only a player outline above a deck that covers a lower car', () => {
		const path = buildRoadPath(track.points, track.terrain)
		const base = createRace({
			path,
			playerCar: 'blue',
			difficulty: 'normal',
			laps: 2,
		})
		const index = path.points.findIndex(
			(_, i) => path.roadSurface.at(i).structureHeight === 24 && path.roadSurface.at(i + 1).structureHeight === 24,
		)
		const point = requireFixture(path.points[index])
		const upper = new Graphics()
		const lower = new Graphics()
		const vehicleShadows = new RecordingVehicleShadows()
		let state = {
			...base,
			vehicles: [
				{
					...requireFixture(base.vehicles[0]),
					x: (point.x + requireFixture(path.points[index + 1]).x) / 2,
					y: point.y,
					pathIndex: index,
					z: 0,
					structureRunId: null,
				},
			],
		}
		const scene = {
    renderGroundPresentation() {},
			snapshot: { preferences: {} },
			controller: { snapshot: () => ({ preferences: { lighting: 'day' } }) },
			controls: {
				consumeBoostRequest: () => false,
				snapshot: () => ({ steering: 0, throttle: 1, braking: false }),
			},
			vehicleGraphics: lower,
			upperVehicleGraphics: upper,
			vehicleShadows,
			effectGraphics: new Graphics(),
			raceEffectLayers: [{}, { raised: true }],
			lowerRaceEffects: new Graphics(),
			upperRaceEffects: new Graphics(),
			game: { loop: { rawDelta: 16 } },
			isCoveredByBridgeDeck: getBridgeDeckOcclusion(buildTrackGeometry(track)),
			raceSession: { advance() {}, snapshot: () => ({ state }) },
		}
		Object.setPrototypeOf(scene, RaceScene.prototype)
		RaceScene.prototype.update.call(scene as never, 0, 16)
		expect(lower.bodies).toHaveLength(1)
		expect(upper.bodies).toHaveLength(0)
		expect(upper.outlines).toEqual(lower.bodies)
		expect(upper.strokes).toBeGreaterThan(0)
		expect(vehicleShadows.calls.filter(({ raised }) => raised)).toHaveLength(0)

		const covered = requireFixture(state.vehicles[0])
		state = { ...state, vehicles: [{ ...covered, player: false }] }
		RaceScene.prototype.update.call(scene as never, 0, 16)
		expect(lower.bodies).toHaveLength(1)
		expect(upper.bodies).toHaveLength(0)

		expect(upper.outlines).toHaveLength(0)
		const open = { ...covered, y: covered.y + 200 }
		state = { ...state, vehicles: [open] }
		RaceScene.prototype.update.call(scene as never, 0, 16)
		expect(lower.bodies).toHaveLength(1)
		expect(upper.bodies).toHaveLength(0)
		expect(upper.outlines).toHaveLength(0)

		Object.assign(scene, { zoneRenderer: { covers: () => true, update: vi.fn() } })
		RaceScene.prototype.update.call(scene as never, 0, 16)
		expect(upper.outlines).toEqual(lower.bodies)
		expect(upper.bodies).toHaveLength(0)
		state = { ...state, vehicles: [{ ...open, z: 48, jumpFlight: true, grounded: false }] }
		RaceScene.prototype.update.call(scene as never, 0, 16)
		expect(upper.bodies).toHaveLength(1)
		expect(upper.outlines).toHaveLength(0)
	})
})

it('makes an intentional airborne car visibly larger and gives it a night shadow', () => {
  const path = buildRoadPath(track.points, track.terrain)
  const base = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1 })
  const player = requireFixture(base.vehicles[0])
  const grounded = { ...player, z: path.roadSurface.at(player.pathIndex, player).height, grounded: true, jumpFlight: false }
  const flying = { ...grounded, z: grounded.z + 32, grounded: false, jumpFlight: true, verticalVelocity: 0 }
  const draw = vi.fn((_car: string, _x: number, _y: number, _pose: { angle: number; scaleX: number; scaleY: number; depth: number }) => true)
  renderVehicles(new Graphics() as never, [grounded, flying], path, { draw })
  expect(draw.mock.calls).toHaveLength(2)
  expect(draw).toHaveBeenNthCalledWith(2, flying.car, flying.x, flying.y, { angle: flying.angle,
    scaleX: expect.any(Number), scaleY: expect.any(Number), depth: 5 })
  expect(draw.mock.calls[1]?.[3].scaleX).toBeGreaterThan(draw.mock.calls[0]?.[3].scaleX ?? 0)
  expect(projectVehicleShadow(grounded, path.terrainSurface, true)?.center).toEqual({ x: grounded.x, y: grounded.y })
  expect(projectVehicleShadow(flying, path.terrainSurface, true)?.alpha).toBeGreaterThan(0)
})


it('grows continuously with absolute elevation and remains bounded', () => {
  expect(elevationVisualScale(0)).toBe(VEHICLE_VISUAL_SCALE)
  for (const height of [12, 24, 48, 72]) {
    expect(elevationVisualScale(height)).toBeGreaterThan(elevationVisualScale(height - 1))
    expect(elevationVisualScale(height) - elevationVisualScale(height - 1)).toBeLessThan(0.1)
  }
  expect(elevationVisualScale(999)).toBe(elevationVisualScale(72))
  expect(elevationVisualScale(-24)).toBe(VEHICLE_VISUAL_SCALE)
  expect(elevationVisualScale(NaN)).toBe(VEHICLE_VISUAL_SCALE)
})

it('retains rotated, elevated stock bodies and vector outlines touching the viewport', () => {
  const path = buildRoadPath(track.points, track.terrain)
  const race = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1 })
  const car = { ...requireFixture(race.vehicles[0]), player: false, car: 'yellow' as const, x: 20, y: -13,
    angle: 0, z: 0, grounded: true, landingIntensity: 0, suspensionCompression: 0, braking: true }
  const graphics = new Graphics()
  const viewport = { left: 0, right: 100, top: 0, bottom: 100 }
  // Yellow's exposed vector wheels extend beyond its narrower bitmap.
  renderVehicles(graphics as never, [car, { ...car, x: 400 }], path, undefined, { viewport })
  expect(graphics.bodies).toEqual([{ x: car.x, y: car.y }])
  const draw = vi.fn(() => true)
  const skipStockBody = vi.fn()
  const flying = { ...car, y: -29, angle: Math.PI / 2, z: 72, grounded: false, jumpFlight: true, braking: false }
  renderVehicles(graphics as never, [flying, { ...flying, x: 500 }], path, { draw, skipStockBody }, { viewport })
  expect(draw).toHaveBeenCalledExactlyOnceWith('yellow', flying.x, flying.y, {
    angle: flying.angle, scaleX: expect.any(Number), scaleY: expect.any(Number), depth: graphics.depth,
  })
  expect(skipStockBody).toHaveBeenCalledExactlyOnceWith('yellow')
})

it('keeps the local player and custom painters without a stock culling contract', () => {
  const path = buildRoadPath(track.points, track.terrain)
  const race = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1 })
  const player = { ...requireFixture(race.vehicles[0]), x: 500, y: 500, braking: false }
  const ai = { ...player, player: false }
  const draw = vi.fn(() => true)
  const skipStockBody = vi.fn()
  const viewport = { left: 0, right: 100, top: 0, bottom: 100 }
  renderVehicles(new Graphics() as never, [player, ai], path, { draw, skipStockBody }, { viewport })
  expect(draw).toHaveBeenCalledOnce()
  expect(skipStockBody).toHaveBeenCalledOnce()
  draw.mockClear()
  renderVehicles(new Graphics() as never, [ai], path, { draw }, { viewport })
  expect(draw).toHaveBeenCalledOnce()
})

it('retains braking lens artwork beyond the stock quad and tests each AI shadow separately', () => {
  const path = buildRoadPath(track.points, track.terrain)
  const race = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1 })
  // Behind Blue's rear edge (−20), the 2.2-unit lens at −19 extends to −20.1.
  const ai = { ...requireFixture(race.vehicles[0]), player: false, x: 17.65, y: 20, angle: 0,
    z: 0, grounded: true, braking: true, landingIntensity: 0, suspensionCompression: 0 }
  const viewport = { left: -100, right: 0, top: 0, bottom: 100 }
  const graphics = new Graphics()
  const renderBodies = renderVehicles.bind(undefined, graphics as never)
  const draw = vi.fn(() => true)
  renderBodies([ai], path, { draw, skipStockBody: vi.fn() }, { viewport })
  expect(draw).toHaveBeenCalledOnce()
  expect(graphics.fillColors).toContain(0xff1629)
  expect(graphics.fillOpacities).toEqual([1, 1])
  graphics.clear()
  renderBodies([ai, { ...ai, player: true, braking: false }], path, { draw })
  expect(graphics.fillColors).toEqual([0xff1629, 0xffc5ac])
  expect(graphics.fillOpacities).toEqual([0.72, 0.72])
  const drawRival = vi.fn<VehicleBodyPainter['draw']>(() => true)
  renderBodies([ai, { ...ai, car: 'red' }], path, { draw: drawRival })
  expect(drawRival.mock.calls.map(([car, , , pose]) => [car, pose.opacity ?? 1])).toEqual([['blue', 1], ['red', 0.65]])
  const shadowDraw = vi.fn<(shadow: VehicleShadow, raised: boolean, bounds?: typeof viewport) => void>()
  renderVehicleShadows({ draw: shadowDraw }, [{ ...ai, player: true }, ai], path, false, viewport)
  expect(shadowDraw.mock.calls.map(call => call[2])).toEqual([undefined, undefined, viewport, viewport])
})

it('scales player, AI, ghost and nearby body art at level two without shifting their centers or shadows', () => {
  const path = buildRoadPath(track.points, track.terrain)
  const race = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1 })
  const car = { ...requireFixture(race.vehicles[0]), z: 48, grounded: true, landingIntensity: 0, suspensionCompression: 0, braking: false }
  const scale = elevationVisualScale(48)
  const draw = vi.fn(() => true)
  const drawPlayer = vi.fn(() => true)
  renderVehicles(new Graphics() as never, [{ ...car, player: false }, car], path, { draw, drawPlayer })
  expect(drawPlayer).toHaveBeenCalledWith(car.car, car.x, car.y, { angle: car.angle, scaleX: scale, scaleY: scale, depth: 5, moving: Math.abs(car.speed) > 5, speed: car.speed })
  expect(draw).toHaveBeenCalledWith(car.car, car.x, car.y, { angle: car.angle, scaleX: scale, scaleY: scale, depth: 5, opacity: 0.48 })
  const ghost = { car: car.car, x: car.x, y: car.y, z: car.z, angle: car.angle, t: 0, structureRunId: null }
  const graphics = new Graphics()
  renderGhostVehicle(graphics as never, ghost)
  expect(graphics.scales).toEqual([{ x: scale, y: scale }])
  graphics.clear()
  const nearbyShadowDraw = vi.fn<(shadow: VehicleShadow, raised: boolean) => void>()
  renderNearbyVehicle(graphics as never, { ...ghost, angle: 0 }, { draw }, { draw: nearbyShadowDraw }, true)
  expect(draw).toHaveBeenLastCalledWith(car.car, car.x, car.y, { angle: 0, scaleX: scale, scaleY: scale, depth: 5 })
  expect(nearbyShadowDraw).toHaveBeenCalledWith({
    car: car.car,
    center: { x: ghost.x + 2 * VEHICLE_VISUAL_SCALE, y: ghost.y + 3 * VEHICLE_VISUAL_SCALE }, angle: 0,
    length: 34 * VEHICLE_VISUAL_SCALE, width: 17 * VEHICLE_VISUAL_SCALE, alpha: 0.2,
  }, true)
  const groundShadow = projectVehicleShadow({ ...car, z: 0 }, path.terrainSurface, false, 0)
  const highShadow = projectVehicleShadow(car, path.terrainSurface, false, 48)
  if (!groundShadow || !highShadow) throw new Error('Expected day shadows')
  expect(highShadow.center).toEqual(groundShadow.center)
  expect(highShadow.width).toBeCloseTo(groundShadow.width * 1.15)
  expect(highShadow.length).toBeCloseTo(groundShadow.length * 1.15)
  const groundLights = transformVehicleLights(car.car, car, false)
  const highLights = transformVehicleLights(car.car, car, false, vehicleScaleOnPath(car, path))
  const distance = (p: Vector2) => Math.hypot(p.x - car.x, p.y - car.y)
  expect(distance(highLights.headlights[0])).toBeCloseTo(distance(groundLights.headlights[0]) * 1.15)
})


it.each(CAR_IDS)('keeps the %s grounded shadow close while jumps separate it', car => {
  const path = buildRoadPath(track.points, track.terrain)
  const pose = { car, x: 100, y: 100, angle: 0.7, z: 48, grounded: true }
  const grounded = projectVehicleShadow(pose, path.terrainSurface, false, 48)
  const contact = projectVehicleContactShadow(pose)
  const flying = { ...pose, z: 72, grounded: false }
  const airborne = projectVehicleShadow(flying, path.terrainSurface, false, 48)
  if (!grounded || !airborne || !contact) throw new Error('Expected vehicle shadows')
  const distance = (p: Vector2) => Math.hypot(p.x - pose.x, p.y - pose.y)
  expect(distance(grounded.center)).toBeLessThan(4)
  expect(distance(contact.center)).toBeLessThan(4)
  expect(grounded.alpha).toBeLessThan(0.3)
  expect(distance(airborne.center)).toBeGreaterThan(distance(grounded.center) + 30)
  expect(airborne.alpha).toBeLessThan(grounded.alpha)
  expect(projectVehicleContactShadow(flying)).toBeNull()
  expect(projectVehicleShadow(pose, path.terrainSurface, false)?.center).toEqual(grounded.center)
})
