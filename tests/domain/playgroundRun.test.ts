import { describe, expect, it } from 'vitest'
import type { TrackPoint } from '@/domain/model'
import { createPlaygroundRun } from '@/domain/playground/run'
import { finishGateNumber, pendingTimingGateIndex } from '@/domain/race/arcadeTimingGate'
import { RACE_TICK_SECONDS, stepRace } from '@/domain/race/raceEngine'
import { createRace } from '@/domain/race/raceFactory'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { requireFixture } from '../fixtures/requireFixture'

const COAST = { steering: 0, throttle: 0, braking: false }
const DRIVE = { ...COAST, throttle: 0.5 }
const RANDOM = { next: () => 0.5 }

function soloStage({ jump = false, checkpoints = [0.4, 0.7] }: {
  readonly jump?: boolean
  readonly checkpoints?: readonly number[]
} = {}): RaceState {
  const points: readonly TrackPoint[] = [
    { id: 'approach', x: 0, y: 0, surface: 'street' },
    { id: 'ramp', x: 120, y: 0, surface: 'street', ...(jump ? { structure: 'jump' } : {}) },
    { id: 'landing', x: 240, y: 0, surface: 'street' },
    { id: 'finish', x: 1200, y: 0, surface: 'street' },
  ]
  const path = buildRoadPath(points, EMPTY_TERRAIN, undefined, 'point-to-point')
  const base = createRace({ path, routeKind: 'point-to-point', playerCar: 'red', difficulty: 'normal',
    laps: 1, recoveryCheckpoints: checkpoints })
  return { ...base, phase: 'running', vehicles: [requireFixture(base.vehicles[0])] }
}

function withPlayer(state: RaceState, player: Partial<RaceVehicle>): RaceState {
  return { ...state, vehicles: [{ ...requireFixture(state.vehicles[0]), ...player }] }
}

function approachGate(state: RaceState, gate: number, distance = 1): RaceState {
  const index = pendingTimingGateIndex(state, gate)
  const sample = requireFixture(state.path.points[index])
  return withPlayer(state, { x: sample.x - distance, y: sample.y, pathIndex: index - 1, angle: 0, speed: 180, vx: 180 })
}

describe('Time Bomb playground run', () => {
  it('awards real swept gates before the fuse expires and uses the exact finish time', () => {
    const run = createPlaygroundRun({ kind: 'time-bomb', seconds: 5, bonus: 2 })
    let state = { ...soloStage(), elapsed: 4.99 }
    const finish = finishGateNumber(state)
    for (let gate = 1; gate <= finish; gate++) {
      const frame = run.step(approachGate(state, gate), COAST, RACE_TICK_SECONDS, RANDOM)
      const crossing = frame.events.find(event => event.type === 'gate-crossed' && event.gate === gate)
      if (crossing?.type !== 'gate-crossed') throw new Error(`Missing crossing ${gate}`)
      state = frame.state
      const earned = Math.min(gate, finish - 1)
      expect(run.read().count).toBe(earned)
      expect(run.read().remaining).toBeCloseTo(5 + earned * 2 - (gate === finish ? crossing.time : state.elapsed), 7)
    }
    expect(run.read().outcome).toBe('complete')
    expect(state.phase).toBe('finished')
  })

  it('does not extend the fuse for a crossing that happens after expiry on the same tick', () => {
    const run = createPlaygroundRun({ kind: 'time-bomb', seconds: 5, bonus: 2 })
    const state = approachGate({ ...soloStage(), elapsed: 4.999 }, 1, 2)
    const normal = stepRace(state, COAST, RACE_TICK_SECONDS, RANDOM)
    expect(normal.events).toContainEqual(expect.objectContaining({ type: 'gate-crossed', gate: 1 }))
    const frame = run.step(state, COAST, RACE_TICK_SECONDS, RANDOM)
    expect(run.read()).toMatchObject({ outcome: 'timeout', remaining: 0, count: 0 })
    expect(frame.state.phase).toBe('finished')
  })

  it('keeps a paused fuse stable and restores the starting clock on retry', () => {
    const run = createPlaygroundRun({ kind: 'time-bomb', seconds: 5, bonus: 2 })
    const state = soloStage()
    run.step({ ...state, paused: true }, COAST, RACE_TICK_SECONDS, RANDOM)
    expect(run.read().remaining).toBe(5)
    run.step(approachGate(state, 1), COAST, RACE_TICK_SECONDS, RANDOM)
    expect(run.read().count).toBe(1)
    run.reset()
    expect(run.read()).toMatchObject({ remaining: 5, count: 0 })
    expect(run.read().outcome).toBeUndefined()
  })
})

describe('Coin Rush playground run', () => {
  it('gathers a coin once, then completes early when the last coin is collected', () => {
    const run = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 0, y: 0 }, { x: 200, y: 0 }] })
    const start = withPlayer(soloStage(), { x: 0, y: 0 })
    const first = run.step(start, COAST, RACE_TICK_SECONDS, RANDOM)
    const progress = run.read()
    expect(progress.collected).toEqual(new Set([0]))
    const second = run.step(first.state, COAST, RACE_TICK_SECONDS, RANDOM)
    expect(run.read().count).toBe(1)
    const third = run.step(withPlayer(second.state, { x: 200, y: 0 }), COAST, RACE_TICK_SECONDS, RANDOM)
    expect(run.read()).toMatchObject({ collected: new Set([0, 1]), count: 2, outcome: 'complete' })
    expect(progress.collected).toEqual(new Set([0]))
    expect(third.state.phase).toBe('finished')
    expect(third.events).toContainEqual({ type: 'race-finished', reason: 'finished' })
    run.reset()
    expect(run.read().collected.size).toBe(0)
  })

  it('never collects a coin while flying', () => {
    const run = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 100, y: 0 }] })
    const state = withPlayer(soloStage(), { x: 100, y: 0, z: 24, verticalVelocity: 10, grounded: false })
    run.step(state, COAST, RACE_TICK_SECONDS, RANDOM)
    expect(run.read().count).toBe(0)
  })

  it('does not collect coins between a stuck car and its recovery position', () => {
    const stage = soloStage()
    const stuck = withPlayer({ ...stage, elapsed: 3 }, { x: 100, y: 300, stuckDuration: 2, lastRoadContactIndex: 0 })
    const recovered = stepRace(stuck, DRIVE, RACE_TICK_SECONDS, RANDOM)
    expect(recovered.events).toContainEqual(expect.objectContaining({ type: 'vehicle-recovered', reason: 'off-road' }))
    const destination = requireFixture(recovered.state.vehicles[0])
    const coin = { x: (100 + destination.x) / 2, y: (300 + destination.y) / 2 }
    const run = createPlaygroundRun({ kind: 'coin-rush', coins: [coin] })
    run.step(stuck, DRIVE, RACE_TICK_SECONDS, RANDOM)
    expect(run.read().count).toBe(0)
  })

  it('does not complete at the race finish or start a missed-checkpoint countdown', () => {
    const run = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 60, y: 0 }] })
    const stage = soloStage({ checkpoints: [] })
    const approach = approachGate(stage, finishGateNumber(stage))
    expect(stepRace(approach, COAST, RACE_TICK_SECONDS, RANDOM).state.phase).toBe('finished')
    const crossed = run.step(approach, COAST, RACE_TICK_SECONDS, RANDOM)
    expect(crossed.state.phase).toBe('running')
    expect(crossed.events.some(event => event.type === 'gate-crossed' || event.type === 'race-finished')).toBe(false)
    expect(requireFixture(crossed.state.vehicles[0]).finishedAt).toBeNull()

    const outside = withPlayer(approach, { y: 500 })
    expect(stepRace(outside, COAST, RACE_TICK_SECONDS, RANDOM).state.missedCheckpoint).toBeDefined()
    expect(run.step(outside, COAST, RACE_TICK_SECONDS, RANDOM).state.missedCheckpoint).toBeUndefined()
  })

  it('expires after sixty simulated seconds with the collected count intact', () => {
    const run = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 0, y: 0 }, { x: 200, y: 0 }] })
    const start = withPlayer(soloStage(), { x: 0, y: 0 })
    const first = run.step(start, COAST, RACE_TICK_SECONDS, RANDOM)
    run.step({ ...first.state, elapsed: 60 - RACE_TICK_SECONDS }, COAST, RACE_TICK_SECONDS, RANDOM)
    expect(run.read()).toMatchObject({ count: 1, remaining: 0, outcome: 'timeout' })
  })
})

describe('Precision Jump playground run', () => {
  it('ignores an ordinary impact on the target', () => {
    const run = createPlaygroundRun({ kind: 'precision-jump', target: { x: 100, y: 0 } })
    const state = withPlayer(soloStage(), { x: 100, y: 0, z: 1, verticalVelocity: -180, grounded: false })
    const result = run.step(state, COAST, RACE_TICK_SECONDS, RANDOM)
    expect(result.events).toContainEqual(expect.objectContaining({ type: 'vehicle-landed' }))
    expect(run.read().outcome).toBeUndefined()
    expect(result.state.phase).toBe('running')
  })

  it.each([
    [340, 0, 'complete'],
    [340, 300, 'miss'],
  ] as const)('scores only the first authored ramp landing at a target of (%i, %i)', (x, y, outcome) => {
    const run = createPlaygroundRun({ kind: 'precision-jump', target: { x, y } })
    const base = soloStage({ jump: true })
    const lip = requireFixture(base.path.roadSurface.jumpLips[0])
    const position = { x: lip.center.x - 3, y: 0 }
    const support = base.path.roadSurface.at(lip.beforeIndex, position)
    let state = withPlayer(base, { ...position, z: support.height, pathIndex: lip.beforeIndex, structureRunId: support.structureRunId,
      angle: 0, speed: 180, vx: 180 })
    let launched = false
    for (let tick = 0; tick < 180 && state.phase === 'running'; tick++) {
      const frame = run.step(state, DRIVE, RACE_TICK_SECONDS, RANDOM)
      state = frame.state
      launched ||= frame.events.some(event => event.type === 'vehicle-jumped')
    }
    const player = requireFixture(state.vehicles[0])
    expect(launched).toBe(true)
    expect(player.grounded).toBe(true)
    expect(run.read()).toMatchObject({ outcome, distance: Math.hypot(player.x - x, player.y - y) })
    expect(state.phase).toBe('finished')
  })
})
