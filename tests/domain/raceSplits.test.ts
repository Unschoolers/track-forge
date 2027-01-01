import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createRace } from '@/domain/race/raceFactory'
import { recoverRacePlayer, stepRace, stepRaceTick, stepSoloReplayTick } from '@/domain/race/raceEngine'
import type { RaceState } from '@/domain/race/raceState'
import { buildRoadPath, nearestPathPoint } from '@/domain/track/pathBuilder'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { raceProgress } from '@/domain/race/ranking'
import { freezeCupCourse } from '@/domain/race/remoteCupCourse'
import { planRivalSplit } from '@/domain/race/splitRouteGuidance'
import { requireFixture } from '../fixtures/requireFixture'
import { splitStage } from '../fixtures/splitStage'

const motion = vi.hoisted(() => new Map<string, { x: number; y: number }>())
vi.mock('@/domain/race/vehiclePhysics', async importOriginal => {
  const actual = await importOriginal<typeof import('@/domain/race/vehiclePhysics')>()
  return { ...actual, stepVehicle: (...args: Parameters<typeof actual.stepVehicle>) => {
    const target = motion.get(args[0].id)
    return target ? { ...args[0], ...target } : actual.stepVehicle(...args)
  } }
})

const road = (x: number, y: number) => ({ x, y, surface: 'street' as const, curve: 'corner' as const })
const input = { throttle: 0, steering: 0, braking: false }
const random = { next: () => 0.5 }

function course(reversed: boolean) {
  const trunk = buildRoadPath([road(0, 0), road(1050, 0), road(1050, 550), road(0, 550), road(0, 0)], EMPTY_TERRAIN)
  const entryIndex = requireFixture(nearestPathPoint(trunk, { x: 240, y: 0 })).index
  const exitIndex = requireFixture(nearestPathPoint(trunk, { x: 790, y: 0 })).index
  const entry = requireFixture(trunk.points[entryIndex])
  const exit = requireFixture(trunk.points[exitIndex])
  const bypass = buildRoadPath([road(entry.x, entry.y), road(entry.x + 100, 120), road(exit.x - 100, 120), road(exit.x, exit.y)], EMPTY_TERRAIN, undefined, 'point-to-point')
  const path = { ...trunk, splits: [{ id: 'bypass', entryIndex, exitIndex, path: bypass }] }
  const race = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 2, recoveryCheckpoints: [0.5, 0.75], reversed })
  const start = reversed ? exitIndex + 2 : entryIndex - 2
  const vehicle = { ...requireFixture(race.vehicles[0]), ...requireFixture(path.points[start]), pathIndex: start, gridApproach: false, nextSector: reversed ? 3 : 1 }
  return { race: { ...race, phase: 'running' as const, vehicles: [vehicle] }, bypass, entryIndex, exitIndex }
}

function sendMotion(race: RaceState, point: { x: number; y: number }): RaceState {
  motion.set('player', point)
  return stepRace(race, input, 1 / 60, random).state
}

describe('split route simulation', () => {
  beforeEach(() => motion.clear())

  it.each([false, true])('keeps live and solo on the steered arm until a legal merge (reverse=%s)', reversed => {
    const { race: start, bypass, entryIndex, exitIndex } = course(reversed)
    let live: RaceState = start
    let solo: RaceState = start
    const points = reversed ? [...bypass.points].reverse() : bypass.points
    for (const point of points) {
      motion.set('player', point)
      const frame = { tick: live.tick + 1, controls: { player: input } }
      live = stepRaceTick(live, frame, random).state
      solo = stepSoloReplayTick(solo, frame, random).state
      expect(live.vehicles).toEqual(solo.vehicles)
      if (point.y > 100) {
        expect(live.vehicles[0]).toMatchObject({ currentSurface: 'street', splitArm: { splitId: 'bypass', arm: 'alternate' } })
      }
    }
    const merged = requireFixture(live.vehicles[0])
    expect(merged.currentSurface).toBe('street')
    expect(merged.splitArm).toBeUndefined()
    expect(merged.pathIndex).toBe(reversed ? entryIndex : exitIndex)
    expect(merged.nextSector).toBe(reversed ? 3 : 1)
    expect(merged.lap).toBe(0)
  })

  it.each([false, true])('uses equivalent trunk progress and recovers on the selected arm (reverse=%s)', reversed => {
    const { race: start, bypass, entryIndex, exitIndex } = course(reversed)
    const branch = reversed ? [...bypass.points].reverse() : bypass.points
    const midpoint = Math.floor(bypass.points.length / 2)
    const halfway = branch.slice(0, midpoint + 1).reduce(sendMotion, start)
    const beforeCut = requireFixture(halfway.vehicles[0])
    const expected = raceProgress({ ...beforeCut, splitProgressIndex: undefined, pathIndex: (entryIndex + exitIndex) / 2 }, start.path.points.length, 0, reversed)
    expect(Math.abs(raceProgress(beforeCut, start.path.points.length, 0, reversed) - expected)).toBeLessThan(1)

    const pastMerge = requireFixture(start.path.points[reversed ? entryIndex - 8 : exitIndex + 8])
    const cut = sendMotion(halfway, pastMerge)
    expect(cut.vehicles[0]).toMatchObject({ currentSurface: 'grass', splitArm: beforeCut.splitArm })
    const recovered = requireFixture(recoverRacePlayer(cut).vehicles[0])
    expect(recovered.splitArm).toEqual(beforeCut.splitArm)
    expect(recovered.pathDistance).toBeCloseTo(beforeCut.pathDistance)
    expect(recovered.y).toBeGreaterThan(100)
    expect(recovered.lap).toBe(beforeCut.lap)
    expect(recovered.nextSector).toBe(beforeCut.nextSector)
  })

  it('keeps a straight stage run on the original road despite the offset starting lane', () => {
    const track = splitStage()
    const race = createRace({ path: buildTrackGeometry(track).path, routeKind: 'point-to-point',
      playerCar: 'blue', difficulty: 'normal', laps: 1, recoveryCheckpoints: track.recoveryCheckpoints })
    const car = requireFixture(race.vehicles[0])
    let current: RaceState = { ...race, phase: 'running', vehicles: [car] }
    const visited = new Set<string>()
    for (let tick = 1; tick <= 3600 && current.phase === 'running'; tick++) {
      const result = stepSoloReplayTick(current, { tick, controls: { player: { ...input, throttle: 1 } } }, random)
      const arm = result.state.vehicles[0]?.splitArm?.arm
      if (arm) visited.add(arm)
      expect(result.events.some(event => event.type === 'vehicle-recovered')).toBe(false)
      current = result.state
    }
    expect([...visited]).toEqual(['original'])
    expect(current.vehicles[0]).toMatchObject({ lap: 1, nextSector: 1 })
    expect(current.vehicles[0]?.finishedAt).not.toBeNull()
  })

  it('finishes the alternate stage with the same real controls and timing on live and replay entry points', () => {
    const track = freezeCupCourse(splitStage(), `official-event-${'b'.repeat(64)}`)
    const path = buildTrackGeometry(track).path
    const branch = requireFixture(path.splits?.[0])
    const steeringLine = [...path.points.slice(0, branch.entryIndex), ...branch.path.points, ...path.points.slice(branch.exitIndex + 1)]
    const race = createRace({ path, routeKind: 'point-to-point', playerCar: 'blue',
      difficulty: 'normal', laps: 1, recoveryCheckpoints: track.recoveryCheckpoints })
    const car = requireFixture(race.vehicles[0])
    let live: RaceState = { ...race, phase: 'running', vehicles: [car] }
    let solo = live
    const visited = new Set<string>()
    const crossed = []
    for (let tick = 1; tick <= 3600 && live.phase === 'running'; tick++) {
      const driver = requireFixture(live.vehicles[0])
      const target = requireFixture(steeringLine.find(point => point.x >= driver.x + 24) ?? steeringLine.at(-1))
      const heading = Math.atan2(target.y - driver.y, Math.max(14, target.x - driver.x))
      const delta = heading - driver.angle
      const steer = Math.max(-1, Math.min(1, Math.atan2(Math.sin(delta), Math.cos(delta)) * 2.7))
      const frame = { tick, controls: { player: { steering: steer, throttle: driver.speed < 88 ? 1 : 0, braking: false } } }
      const rendered = stepRaceTick(live, frame, random)
      const verified = stepSoloReplayTick(solo, frame, random)
      expect(rendered.state.vehicles).toEqual(verified.state.vehicles)
      expect(rendered.events).toEqual(verified.events)
      const arm = rendered.state.vehicles[0]?.splitArm?.arm
      if (arm) visited.add(arm)
      crossed.push(...rendered.events.filter(event => event.type === 'gate-crossed').map(event => event.gate))
      live = rendered.state
      solo = verified.state
    }
    expect([...visited]).toEqual(['alternate'])
    expect(crossed).toEqual([1, 2])
    expect(live.vehicles[0]?.finishedAt ?? null).not.toBeNull()
  })

  it('does not award an earlier checkpoint when an off-road approach reaches a split', () => {
    const { race: initial, bypass, entryIndex } = course(false)
    const gate = entryIndex - 3
    const approach = requireFixture(initial.path.points[gate - 1])
    const start = createRace({ path: initial.path, playerCar: 'blue', difficulty: 'normal', laps: 2 })
    const car = { ...requireFixture(start.vehicles[0]), x: approach.x, y: 80, pathIndex: gate - 1, gridApproach: false }
    let current: RaceState = { ...start, phase: 'running', timingGates: [gate], vehicles: [car] }
    const acrossGate = requireFixture(initial.path.points[gate + 1])
    current = sendMotion(current, { x: acrossGate.x, y: 80 })
    expect(current.missedCheckpoint?.gate).toBe(1)
    expect(current.vehicles[0]?.nextSector).toBe(1)
    for (const point of bypass.points.slice(0, 55)) current = sendMotion(current, point)
    expect(current.vehicles[0]).toMatchObject({ splitArm: { arm: 'alternate' }, nextSector: 1, lap: 0 })
    const recovered = requireFixture(recoverRacePlayer(current).vehicles[0])
    expect(recovered.splitArm).toBeUndefined()
    expect(recovered.pathIndex).toBeLessThan(gate)
    expect(recovered.nextSector).toBe(1)
  })

  it.each([false, true])('lets steering cross the connected pavement before commitment (reverse=%s)', reversed => {
    const { race: start, bypass } = course(reversed)
    const branch = reversed ? [...bypass.points].reverse() : bypass.points
    let current: RaceState = start
    let claimed = false
    let supportedBeforeChoice = false
    for (const point of branch) {
      const target = { ...point, y: point.y <= 24 ? 0 : point.y }
      current = sendMotion(current, target)
      const vehicle = requireFixture(current.vehicles[0])
      if (point.y > 42 && !vehicle.splitArm && vehicle.currentSurface === 'street') supportedBeforeChoice = true
      if (vehicle.splitArm?.arm === 'alternate') claimed = true
      expect(vehicle.splitArm?.arm).not.toBe('original')
    }
    expect(supportedBeforeChoice).toBe(true)
    expect(claimed).toBe(true)
    expect(current.vehicles[0]?.splitArm).toBeUndefined()
  })

  it('allows a fresh decision at the next split after legally merging', () => {
    const trunk = buildRoadPath([road(0, 0), road(1750, 0)], EMPTY_TERRAIN, undefined, 'point-to-point')
    const splits = [220, 780].map((start, index) => {
      const entryIndex = requireFixture(nearestPathPoint(trunk, { x: start, y: 0 })).index
      const exitIndex = requireFixture(nearestPathPoint(trunk, { x: start + 480, y: 0 })).index
      const entry = requireFixture(trunk.points[entryIndex])
      const exit = requireFixture(trunk.points[exitIndex])
      const offset = index === 0 ? -110 : 110
      const path = buildRoadPath([road(entry.x, entry.y), road(entry.x + 140, offset),
        road(exit.x - 140, offset), road(exit.x, exit.y)], EMPTY_TERRAIN, undefined, 'point-to-point')
      return { id: `bypass-${index}`, entryIndex, exitIndex, path }
    })
    const race = createRace({ path: { ...trunk, splits }, routeKind: 'point-to-point',
      playerCar: 'blue', difficulty: 'normal', laps: 1, recoveryCheckpoints: [0.9] })
    const car = requireFixture(race.vehicles[0])
    let current: RaceState = { ...race, phase: 'running', vehicles: [car] }
    const visited = new Set<string>()
    const first = requireFixture(splits[0])
    const second = requireFixture(splits[1])
    const route = [
      ...trunk.points.slice(0, first.entryIndex), ...first.path.points,
      ...trunk.points.slice(first.exitIndex + 1, second.entryIndex), ...second.path.points,
    ]
    for (const point of route) {
      current = sendMotion(current, point)
      const cursor = current.vehicles[0]?.splitArm
      if (cursor) visited.add(`${cursor.splitId}:${cursor.arm}`)
    }
    expect([...visited]).toEqual(['bypass-0:alternate', 'bypass-1:alternate'])
    expect(current.vehicles[0]).toMatchObject({ nextSector: 1, lap: 0 })
    expect(current.vehicles[0]?.splitArm).toBeUndefined()
  })

  it.each([false, true])('retains the original arm and releases it on a physical backtrack (reverse=%s)', reversed => {
    const { race: start, entryIndex, exitIndex } = course(reversed)
    const indices = Array.from({ length: 16 }, (_, index) => reversed ? exitIndex - index : entryIndex + index)
    let race = indices.reduce<RaceState>((current, index) => sendMotion(current, requireFixture(start.path.points[index])), start)
    expect(race.vehicles[0]?.splitArm?.arm).toBe('original')
    for (const index of [...indices].reverse()) race = sendMotion(race, requireFixture(start.path.points[index]))
    expect(race.vehicles[0]?.splitArm).toBeUndefined()
    expect(race.vehicles[0]?.nextSector).toBe(reversed ? 3 : 1)
  })

  it.each([
    { reversed: false, arm: 'alternate' },
    { reversed: false, arm: 'original' },
    { reversed: true, arm: 'alternate' },
    { reversed: true, arm: 'original' },
  ] as const)('rivals follow their committed arm through the fork and merge ($reversed, $arm)', ({ reversed, arm }) => {
    const { race, entryIndex, exitIndex } = course(reversed)
    const grid = createRace({ path: race.path, playerCar: 'blue', difficulty: 'normal', laps: 2, reversed })
    const startIndex = reversed ? exitIndex + 25 : entryIndex - 25
    const position = requireFixture(race.path.points[startIndex])
    const initial = { ...requireFixture(grid.vehicles[1]), x: position.x, y: position.y, pathIndex: startIndex,
      pathDistance: position.distance, lane: 0, ai: null, nextSector: reversed ? 3 : 1, angle: reversed ? Math.PI : 0,
      gridApproach: false, splitPlan: { splitId: 'bypass', arm } }
    let current: RaceState = { ...race, vehicles: [initial] }
    const entered = new Set<string>()
    for (let tick = 0; tick < 800; tick++) {
      const result = stepRace(current, input, 1 / 60, random)
      expect(result.events.some(event => event.type === 'vehicle-recovered')).toBe(false)
      current = result.state
      const rival = requireFixture(current.vehicles[0])
      if (rival.splitArm) entered.add(rival.splitArm.arm)
      const pastMerge = reversed ? rival.pathIndex < entryIndex - 1 : rival.pathIndex > exitIndex + 1
      if (pastMerge && entered.size > 0) break
    }
    expect([...entered]).toEqual([arm])
    const merged = requireFixture(current.vehicles[0])
    expect(merged.splitArm).toBeUndefined()
    expect(reversed ? merged.pathIndex < entryIndex : merged.pathIndex > exitIndex).toBe(true)
  })

  it.each([false, true])('keeps the first live decision and draws once (reverse=%s)', reversed => {
    const { race } = course(reversed)
    const rival = { ...requireFixture(race.vehicles[0]), player: false }
    const rng = { next: vi.fn(() => 0.1) }
    const chosen = planRivalSplit(race, rival, rng)
    expect(chosen.splitPlan?.arm).toBeDefined()
    expect(planRivalSplit(race, chosen, rng)).toBe(chosen)
    expect(rng.next).toHaveBeenCalledTimes(1)
  })
})
