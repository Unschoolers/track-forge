import { describe, expect, it, vi } from 'vitest'
import { asTrackId } from '@/domain/model'
import { createRace } from '@/domain/race/raceFactory'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { createStarterTrack } from '@/domain/track/starterTrack'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import { CourseCones, type ConeImpact, type ConePainter } from '@/presentation/courseCones'
import { requireFixture } from '../fixtures/requireFixture'

const starter = createStarterTrack(asTrackId('cone-sites'), 1)
const path = buildRoadPath(starter.points, starter.terrain)
const initial = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1 })
const view: WorldBounds = { left: -100, right: 320, top: -100, bottom: 100 }

function vehicle(base: RaceVehicle, overrides: Partial<RaceVehicle>): RaceVehicle {
  return { ...base, x: 0, y: 0, angle: 0, vx: 20, vy: 0, yawRate: 0, grounded: true,
    structureRunId: null, ...overrides }
}

function race(vehicles: readonly RaceVehicle[], elapsed: number, paused = false): RaceState {
  return { ...initial, phase: 'running', elapsed, paused, vehicles }
}

function spyPainter() {
  const stand = vi.fn<(slot: number, position: { x: number; y: number }, rotation: number) => void>()
  const move = vi.fn<(slot: number, impact: ConeImpact, age: number) => void>()
  const trim = vi.fn<(count: number) => void>()
  const destroy = vi.fn<() => void>()
  const painter: ConePainter = { stand, move, trim, destroy }
  return { painter, stand, move, trim, destroy }
}

describe('course cone presentation', () => {
  it('binds only nearby sites to the lightweight painter', () => {
    const spy = spyPainter()
    const cones = new CourseCones(spy.painter)
    cones.place({ x: 10, y: 0 }, 0.2)
    cones.place({ x: 20_000, y: 20_000 }, 0.4)

    cones.render(race([vehicle(requireFixture(initial.vehicles[0]), { vx: 0 })], 1), view)

    expect(spy.stand).toHaveBeenCalledOnce()
    expect(spy.stand).toHaveBeenCalledWith(0, expect.objectContaining({ x: 10, y: 0 }), 0.2)
    expect(spy.trim).toHaveBeenCalledWith(1)
  })

  it('sweeps contact between low frame rate samples using real race vehicles', () => {
    const spy = spyPainter()
    const cones = new CourseCones(spy.painter)
    const player = requireFixture(initial.vehicles[0])
    cones.place({ x: 30, y: 0 }, 0)
    cones.render(race([vehicle(player, { x: 0 })], 1), view)
    cones.render(race([vehicle(player, { x: 35 })], 1.1), view)

    expect(spy.move).toHaveBeenCalledOnce()
    expect(spy.move.mock.calls[0]?.[1].strength).toBeGreaterThan(0)
  })

  it('ignores teleports and the player sweep on recovery', () => {
    const spy = spyPainter()
    const cones = new CourseCones(spy.painter)
    const player = requireFixture(initial.vehicles[0])
    cones.place({ x: 50, y: 0 }, 0)
    cones.render(race([vehicle(player, { x: 0 })], 1), view, 1)
    cones.render(race([vehicle(player, { x: 100 })], 1.1), view, 1)
    cones.render(race([vehicle(player, { x: 0 })], 1.2), view, 2)
    cones.render(race([vehicle(player, { x: 100 })], 1.3), view, 2)

    expect(spy.move).not.toHaveBeenCalled()
  })

  it('restores a displaced cone after it leaves the visible area', () => {
    const spy = spyPainter()
    const cones = new CourseCones(spy.painter)
    const player = requireFixture(initial.vehicles[0])
    cones.place({ x: 20, y: 0 }, 0)
    cones.render(race([vehicle(player, { x: 0 })], 1), view)
    cones.render(race([vehicle(player, { x: 35 })], 1.1), view)
    cones.render(race([vehicle(player, { x: 35, vx: 0 })], 1.2), {
      left: 1_000, right: 1_200, top: 1_000, bottom: 1_200,
    })
    cones.render(race([vehicle(player, { x: 35, vx: 0 })], 1.3), view)

    expect(spy.stand).toHaveBeenCalledTimes(2)
  })

  it('does not strike while parked or paused', () => {
    const spy = spyPainter()
    const cones = new CourseCones(spy.painter)
    const player = requireFixture(initial.vehicles[0])
    cones.place({ x: 20, y: 0 }, 0)
    cones.render({ ...race([vehicle(player, { x: 0 })], 1), phase: 'countdown' }, view)
    cones.render(race([vehicle(player, { x: 0 })], 1.1, true), view)
    cones.render(race([vehicle(player, { x: 35 })], 1.2, true), view)

    expect(spy.move).not.toHaveBeenCalled()
  })

  it('animates AI impacts but sends cues only for the human and rate limits them', () => {
    const spy = spyPainter()
    const onHit = vi.fn<(strength: number) => void>()
    const cones = new CourseCones(spy.painter, onHit)
    const player = vehicle(requireFixture(initial.vehicles[0]), { x: 0 })
    const ai = vehicle(requireFixture(initial.vehicles[1]), { x: 200, player: false })
    cones.place({ x: 30, y: 0 }, 0)
    cones.place({ x: 65, y: 0 }, 0)
    cones.place({ x: 230, y: 0 }, 0)
    cones.render(race([player, ai], 1), view)
    cones.render(race([vehicle(player, { x: 35 }), vehicle(ai, { x: 235, player: false })], 1.03), view)
    cones.render(race([vehicle(player, { x: 70 }), vehicle(ai, { x: 270, player: false })], 1.06), view)

    expect(new Set(spy.move.mock.calls.map(([, impact]) => impact.origin.x))).toEqual(new Set([30, 65, 230]))
    expect(onHit).toHaveBeenCalledOnce()
  })

  it('stops animating once settled and never repeats a hit within the same view', () => {
    const spy = spyPainter()
    const onHit = vi.fn()
    const cones = new CourseCones(spy.painter, onHit)
    cones.place({ x: 20, y: 0 }, 0)
    const car = Object.freeze(vehicle(requireFixture(initial.vehicles[0]), { vx: 220 }))
    cones.render(race([car], 1), view)
    cones.render(race([car], 2), view)
    spy.move.mockClear()
    cones.render(race([car], 3), view)

    expect(spy.move).not.toHaveBeenCalled()
    expect(onHit).toHaveBeenCalledOnce()
  })

  it('cleans up painter resources', () => {
    const spy = spyPainter()
    const cones = new CourseCones(spy.painter)
    cones.place({ x: 10, y: 0 }, 0)
    cones.destroy()
    expect(spy.destroy).toHaveBeenCalledOnce()
  })
})
