import { createLineGraphics } from '../fixtures/visualGraphics'
import { expect, it, vi } from 'vitest'
import type Phaser from 'phaser'
import { PAINT_COLORS } from '@/domain/progression/paintColors'
import { asTrackId } from '@/domain/model'
import { MONSTER_TRUCK_SKIN_ID } from '@/domain/progression/vehicleSkins'
import { createRace } from '@/domain/race/raceFactory'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createStarterTrack } from '@/domain/track/starterTrack'
import type { NearbyEffectPose } from '@/phaser/rendering/nearbyTireEffects'
import { LightTrailHistory, RaceLightTrails, type LightTrailFrame } from '@/phaser/rendering/raceLightTrails'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { transformVehicleLights } from '@/phaser/rendering/vehicleRenderer'

function frame(slot: number, x: number, options: Partial<LightTrailFrame> = {}): LightTrailFrame {
  return { slot, pose: { x, y: 10, angle: 0, car: 'green', structureRunId: null }, scale: { x: 1, y: 1 },
    color: 'gold', raised: false, recovery: 0, ...options }
}

function graphics() {
  const draw = { ...createLineGraphics(), clear: vi.fn(), destroy: vi.fn(), setDepth: vi.fn() }
  draw.setDepth.mockReturnValue(draw)
  return { draw, layer: draw as unknown as Phaser.GameObjects.Graphics }
}

const rgb = (value: string) => Number.parseInt(value.slice(1), 16)

it('forms two moving ribbons from the actual rotated and scaled rear lights of a Legendary body', () => {
  const history = new LightTrailHistory('high')
  const first = frame(-1, 0, { skin: MONSTER_TRUCK_SKIN_ID, color: 'green', scale: { x: 1.2, y: 1.1 },
    pose: { x: 0, y: 10, angle: Math.PI / 2, car: 'green', structureRunId: null } })
  const next = { ...first, pose: { ...first.pose, y: 16 } }
  history.advance([first], 2, true)
  history.advance([next], 4, true)
  const lower = graphics(), upper = graphics()
  history.draw(lower.layer, upper.layer)
  const from = transformVehicleLights('green', first.pose, false, first.scale, first.skin).taillights
  const to = transformVehicleLights('green', next.pose, false, next.scale, next.skin).taillights
  expect(lower.draw.lineBetween).toHaveBeenCalledTimes(6)
  expect(lower.draw.lineBetween).toHaveBeenCalledWith(from[0].x, from[0].y, to[0].x, to[0].y)
  expect(lower.draw.lineBetween).toHaveBeenCalledWith(from[1].x, from[1].y, to[1].x, to[1].y)
  // The stable 'green' slot now displays black: bright core still makes it legible.
  expect(lower.draw.lineStyle).toHaveBeenCalledWith(2.9, rgb(PAINT_COLORS.green.swatch), expect.any(Number))
  expect(lower.draw.lineStyle).toHaveBeenCalledWith(.85, 0xf5fbff, expect.any(Number))
  expect(upper.draw.lineBetween).not.toHaveBeenCalled()
})

it('keeps same-car peers independently tinted and on their respective bridge layers', () => {
  const history = new LightTrailHistory('medium')
  const high = (x: number) => frame(2, x, { raised: true, color: 'violet',
    pose: { x, y: 15, angle: 0, car: 'green', structureRunId: 'bridge' } })
  history.advance([frame(1, 0), high(0)], 0, true)
  history.advance([frame(1, 7), high(9)], 3, true)
  const lower = graphics(), upper = graphics()
  history.draw(lower.layer, upper.layer)
  expect(lower.draw.lineStyle).toHaveBeenCalledWith(2.9, rgb(PAINT_COLORS.gold.swatch), expect.any(Number))
  expect(upper.draw.lineStyle).toHaveBeenCalledWith(2.9, rgb(PAINT_COLORS.violet.swatch), expect.any(Number))
  expect(lower.draw.lineBetween).toHaveBeenCalledTimes(6)
  expect(upper.draw.lineBetween).toHaveBeenCalledTimes(6)
})

it.each([
  { label: 'same-place recovery', cut: frame(1, 18, { recovery: 1 }) },
  { label: 'teleport', cut: frame(1, 200) },
  { label: 'bridge', cut: frame(1, 18, { raised: true }) },
  { label: 'skin change', cut: frame(1, 18, { skin: MONSTER_TRUCK_SKIN_ID }) },
  { label: 'different structure', cut: frame(1, 18, { pose: { ...frame(1, 18).pose, structureRunId: 'bridge' } }) },
])('never connects ribbons across a $label', ({ cut }) => {
  const history = new LightTrailHistory('high')
  history.advance([frame(1, 0)], 0, true)
  history.advance([frame(1, 10)], 2, true)
  history.advance([cut], 4, true)
  const lower = graphics(), upper = graphics()
  history.draw(lower.layer, upper.layer)
  expect(lower.draw.lineBetween).not.toHaveBeenCalled()
  expect(upper.draw.lineBetween).not.toHaveBeenCalled()
  history.advance([{ ...cut, pose: { ...cut.pose, x: cut.pose.x + 8 } }], 6, true)
  history.draw(lower.layer, upper.layer)
  expect((cut.raised ? upper : lower).draw.lineBetween).toHaveBeenCalledTimes(6)
})

it('does not add stationary or paused samples, fades old ribbons, and breaks the paused/rematch continuity', () => {
  const history = new LightTrailHistory('high')
  const draw = () => { const lower = graphics(); history.draw(lower.layer, graphics().layer); return lower.draw }
  history.advance([frame(-1, 0, { moving: false })], 0, true)
  history.advance([frame(-1, 2, { moving: false })], 2, true)
  expect(draw().lineBetween).not.toHaveBeenCalled()
  history.advance([frame(-1, 10)], 4, true)
  const alive = draw()
  history.advance([frame(-1, 10, { moving: false })], 12, true)
  expect(draw().lineBetween).toHaveBeenCalledTimes(alive.lineBetween.mock.calls.length)
  expect(draw().lineStyle.mock.calls[0]?.[2]).toBeLessThan(alive.lineStyle.mock.calls[0]?.[2] ?? 0)
  history.advance([frame(-1, 100)], 12, false)
  expect(draw().lineBetween.mock.calls).toEqual(alive.lineBetween.mock.calls)
  history.advance([frame(-1, 100)], 14, true)
  expect(draw().lineBetween).not.toHaveBeenCalled()
  history.advance([frame(-1, 110)], 16, true)
  history.advance([frame(-1, 110, { moving: false })], 46, true)
  expect(draw().lineBetween).not.toHaveBeenCalled()
  history.advance([frame(-1, 120)], 48, true)
  history.advance([frame(-1, 0)], 0, true)
  expect(draw().lineBetween).not.toHaveBeenCalled()
})

it.each([
  { quality: 'high', maximum: 15 * 6 },
  { quality: 'medium', maximum: 9 * 6 },
  { quality: 'low', maximum: 6 * 4 },
] as const)('caps history and draw commands at $quality quality', ({ quality, maximum }) => {
  const history = new LightTrailHistory(quality)
  for (let tick = 0; tick < 1200; tick++) history.advance([frame(1, tick * 3)], tick, true)
  const lower = graphics()
  history.draw(lower.layer, graphics().layer)
  expect(lower.draw.lineBetween.mock.calls.length).toBeGreaterThan(0)
  expect(lower.draw.lineBetween.mock.calls.length).toBeLessThanOrEqual(maximum)
  history.advance([], 1201, true)
  lower.draw.lineBetween.mockClear()
  history.draw(lower.layer, graphics().layer)
  expect(lower.draw.lineBetween).not.toHaveBeenCalled()
})

it('allocates only two scene-owned layers, ignores stale remote samples, and destroys its graphics', () => {
  const lower = graphics(), upper = graphics()
  const add = vi.fn().mockReturnValueOnce(lower.draw).mockReturnValueOnce(upper.draw)
  const scene = { add: { graphics: add } } as unknown as Phaser.Scene
  const trails = new RaceLightTrails(scene, 'medium', undefined)
  const track = createStarterTrack(asTrackId('trail'), 1)
  const race = createRace({ path: buildRoadPath(track.points, track.terrain), playerCar: 'blue', difficulty: 'normal', laps: 1 })
  const peer = (x: number, sampleTimeMs: number | undefined): NearbyEffectPose => ({ raised: false, pose: {
    slot: 1, t: x, car: 'green', x, y: 0, angle: 0, z: 0, structureRunId: null, recovery: 0,
    ...(sampleTimeMs === undefined ? {} : { sampleTimeMs }), nearbyAppearance: { car: 'green', paint: 'factory', finish: 'matte', lightTrails: 'violet' },
  } })
  const presentation = { player: undefined, playerRaised: false, artwork: undefined, playerRecovery: undefined }
  trails.render({ ...presentation, race, nearby: [peer(0, 0)] })
  expect(add).not.toHaveBeenCalled()
  trails.render({ ...presentation, race: { ...race, phase: 'running', tick: 1 }, nearby: [peer(0, 1)] })
  trails.render({ ...presentation, race: { ...race, phase: 'running', tick: 4 }, nearby: [peer(10, 4)] })
  expect(add).toHaveBeenCalledTimes(2)
  expect(lower.draw.setDepth.mock.calls[0]?.[0]).toBeLessThan(WORLD_RENDER_DEPTH.lowerVehicle)
  expect(upper.draw.setDepth.mock.calls[0]?.[0]).toBeGreaterThan(WORLD_RENDER_DEPTH.structureDeck)
  expect(upper.draw.setDepth.mock.calls[0]?.[0]).toBeLessThan(WORLD_RENDER_DEPTH.upperVehicle)
  expect(lower.draw.lineBetween).toHaveBeenCalledTimes(6)
  lower.draw.lineBetween.mockClear()
  trails.render({ ...presentation, race: { ...race, phase: 'running', tick: 7 }, nearby: [peer(20, undefined)] })
  expect(lower.draw.lineBetween).not.toHaveBeenCalled()
  trails.destroy()
  expect(lower.draw.destroy).toHaveBeenCalledOnce()
  expect(upper.draw.destroy).toHaveBeenCalledOnce()
})

it('draws the equipped local effect through the same layer renderer and clears it on repeated recovery revisions', () => {
  const lower = graphics(), upper = graphics()
  const scene = { add: { graphics: vi.fn().mockReturnValueOnce(lower.draw).mockReturnValueOnce(upper.draw) } } as unknown as Phaser.Scene
  const trails = new RaceLightTrails(scene, 'medium', 'gold')
  const track = createStarterTrack(asTrackId('player-trail'), 1)
  const race = createRace({ path: buildRoadPath(track.points, track.terrain), playerCar: 'blue', difficulty: 'normal', laps: 1 })
  const player = race.vehicles.find(vehicle => vehicle.player)
  if (!player) throw new Error('Missing fixture player')
  const presentation = { nearby: [], playerRaised: false, artwork: undefined }
  const render = (tick: number, dx: number, playerRecovery: number) => trails.render({ ...presentation,
    race: { ...race, phase: 'running', tick }, player: { ...player, x: player.x + dx, speed: 100 }, playerRecovery })
  render(1, 0, 0)
  render(4, 7, 0)
  expect(lower.draw.lineStyle).toHaveBeenCalledWith(2.9, rgb(PAINT_COLORS.gold.swatch), expect.any(Number))
  expect(lower.draw.lineBetween).toHaveBeenCalledTimes(6)
  lower.draw.lineBetween.mockClear()
  render(5, 8, 1)
  expect(lower.draw.lineBetween).not.toHaveBeenCalled()
  render(8, 15, 1)
  expect(lower.draw.lineBetween).toHaveBeenCalledTimes(6)
  lower.draw.lineBetween.mockClear()
  render(9, 16, 2)
  expect(lower.draw.lineBetween).not.toHaveBeenCalled()
  presentation.playerRaised = true
  render(10, 20, 2)
  render(13, 28, 2)
  expect(upper.draw.lineBetween).toHaveBeenCalledTimes(6)
  expect(lower.draw.lineBetween).not.toHaveBeenCalled()
  trails.destroy()
})
