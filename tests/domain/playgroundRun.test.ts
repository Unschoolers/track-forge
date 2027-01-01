import { describe, expect, it } from 'vitest'
import type { TrackPoint } from '@/domain/model'
import { createPlaygroundRun } from '@/domain/playground/run'
import { isDraftRules, isPlaygroundRules } from '@/domain/playground/levels'
import { finishGateNumber, pendingTimingGateIndex } from '@/domain/race/arcadeTimingGate'
import { RACE_TICK_SECONDS, stepRace } from '@/domain/race/raceEngine'
import { createRace } from '@/domain/race/raceFactory'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildRoadPath } from '@/domain/track/pathBuilder'
import { COIN_RADIUS } from '@/domain/playground/model'
import { COIN_DEADLINE_PROOF_VERSION } from '@/domain/playground/proof'
import { requireFixture } from '../fixtures/requireFixture'

const COAST = { steering: 0, throttle: 0, braking: false }
const DRIVE = { ...COAST, throttle: 0.5 }
const BRAKE = { ...COAST, braking: true }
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

function brakeTicks(run: ReturnType<typeof createPlaygroundRun>, initial: RaceState, count: number): RaceState {
  let state = initial
  for (let tick = 0; tick < count; tick += 1) state = run.step(state, BRAKE, RACE_TICK_SECONDS, RANDOM).state
  return state
}

describe('Playground brake reverse', () => {
  it('keeps a short brake tap stopped and leaves ordinary race stepping unchanged', () => {
    const run = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 500, y: 500 }] })
    const initial = soloStage()
    const tapped = brakeTicks(run, initial, 1)
    expect(requireFixture(tapped.vehicles[0])).toMatchObject({ x: requireFixture(initial.vehicles[0]).x, speed: 0 })
    expect(tapped.playerPhysics).toBeUndefined()

    let normal = initial
    for (let tick = 0; tick < 20; tick += 1) normal = stepRace(normal, BRAKE, RACE_TICK_SECONDS, RANDOM).state
    expect(normal.playerPhysics).toBeUndefined()
    expect(requireFixture(normal.vehicles[0]).angle).toBeCloseTo(requireFixture(initial.vehicles[0]).angle)
  })

  it('engages reverse only after holding at rest, preserves forward chassis heading and releases back to forward', () => {
    const run = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 500, y: 500 }] })
    const initial = soloStage()
    const shortHold = brakeTicks(run, initial, 14)
    expect(requireFixture(shortHold.vehicles[0]).speed).toBe(0)
    const held = brakeTicks(run, initial, 15)
    const reversed = requireFixture(held.vehicles[0])
    expect(reversed.x).toBeLessThan(requireFixture(initial.vehicles[0]).x)
    expect(reversed.angle).toBeCloseTo(requireFixture(initial.vehicles[0]).angle, 5)
    expect(held.cameraHints.roadAngle).toBeCloseTo(initial.cameraHints.roadAngle, 5)

    let released = held
    for (let tick = 0; tick < 240 && requireFixture(released.vehicles[0]).speed > 1; tick += 1) {
      released = run.step(released, COAST, RACE_TICK_SECONDS, RANDOM).state
    }
    expect(requireFixture(released.vehicles[0]).speed).toBeLessThanOrEqual(1)
    const stoppedX = requireFixture(released.vehicles[0]).x
    released = run.step(released, COAST, RACE_TICK_SECONDS, RANDOM).state
    const forward = run.step(released, DRIVE, RACE_TICK_SECONDS, RANDOM).state
    expect(requireFixture(forward.vehicles[0]).x).toBeGreaterThan(stoppedX)
    expect(requireFixture(released.vehicles[0]).angle).toBeCloseTo(requireFixture(initial.vehicles[0]).angle, 5)
  })

  it('mirrors the steering sign while reverse travel keeps the chassis and camera facing forward', () => {
    const steer = (amount: number) => {
      const run = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 500, y: 500 }] })
      let state = brakeTicks(run, soloStage(), 14)
      for (let tick = 0; tick < 20; tick += 1) {
        state = run.step(state, { ...BRAKE, steering: amount }, RACE_TICK_SECONDS, RANDOM).state
      }
      return state
    }
    const left = steer(-0.7)
    const right = steer(0.7)
    const leftPlayer = requireFixture(left.vehicles[0])
    const rightPlayer = requireFixture(right.vehicles[0])
    const startY = requireFixture(soloStage().vehicles[0]).y
    expect((leftPlayer.y - startY) * (rightPlayer.y - startY)).toBeLessThan(0)
    expect(leftPlayer.angle * rightPlayer.angle).toBeLessThan(0)
    expect(left.cameraHints.roadAngle).toBeCloseTo(soloStage().cameraHints.roadAngle, 5)
    expect(right.cameraHints.roadAngle).toBeCloseTo(soloStage().cameraHints.roadAngle, 5)
  })

  it('clears a partial hold in the air and during manual recovery, and resets the hold on retry', () => {
    const run = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 500, y: 500 }] })
    const initial = soloStage()
    let airborne = initial
    for (let tick = 0; tick < 15; tick += 1) {
      airborne = run.step(withPlayer(airborne, { grounded: false }), BRAKE, RACE_TICK_SECONDS, RANDOM).state
    }
    expect(airborne.playerPhysics).toBeUndefined()

    const partial = brakeTicks(run, initial, 14)
    run.reset()
    const afterReset = brakeTicks(run, partial, 1)
    expect(afterReset.playerPhysics).toBeUndefined()

    let recovering = withPlayer(initial, { manualRecoveryUntilTick: initial.tick + 10 })
    recovering = brakeTicks(run, recovering, 15)
    expect(recovering.playerPhysics).toBeUndefined()
  })

  it('does not count a paused brake hold toward reverse', () => {
    const run = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 500, y: 500 }] })
    const initial = soloStage()
    const paused = { ...initial, paused: true }
    for (let tick = 0; tick < 20; tick += 1) expect(run.step(paused, BRAKE, RACE_TICK_SECONDS, RANDOM).state).toBe(paused)
    expect(run.read().count).toBe(0)
    expect(run.step(brakeTicks(run, initial, 14), BRAKE, RACE_TICK_SECONDS, RANDOM).state.playerPhysics).toBeUndefined()
  })
})

describe('Time Bomb playground run', () => {
  it('uses each authored checkpoint grant in order, carries the fuse forward and resets it', () => {
    const run = createPlaygroundRun({ kind: 'time-bomb', seconds: 5, bonus: 2, gateSeconds: [3, 7, 11] })
    const finish = finishGateNumber(soloStage())
    expect(finish).toBeGreaterThan(2)
    const first = run.step(approachGate({ ...soloStage(), elapsed: 4 }, 1), COAST, RACE_TICK_SECONDS, RANDOM)
    const firstCrossing = first.events.find(event => event.type === 'gate-crossed' && event.gate === 1)
    if (firstCrossing?.type !== 'gate-crossed') throw new Error('Missing first gate crossing')
    expect(run.read().count).toBe(1)
    expect(run.read().remaining).toBeCloseTo(8 - first.state.elapsed, 7)

    const second = run.step(approachGate({ ...first.state, elapsed: 7 }, 2), COAST, RACE_TICK_SECONDS, RANDOM)
    const secondCrossing = second.events.find(event => event.type === 'gate-crossed' && event.gate === 2)
    if (secondCrossing?.type !== 'gate-crossed') throw new Error('Missing second gate crossing')
    expect(run.read().count).toBe(2)
    expect(run.read().remaining).toBeCloseTo(15 - second.state.elapsed, 7)

    run.reset()
    expect(run.read()).toMatchObject({ remaining: 5, count: 0 })
  })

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
  it('uses objective scale for pickup reach and validates public and draft objectives', () => {
    const small = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 30, y: 0, scale: 0.5 }] })
    const large = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 30, y: 0, scale: 1.5 }] })
    const start = withPlayer(soloStage(), { x: 0, y: 0 })
    small.step(start, COAST, RACE_TICK_SECONDS, RANDOM)
    large.step(start, COAST, RACE_TICK_SECONDS, RANDOM)
    expect(small.read().count).toBe(0)
    expect(large.read().count).toBe(1)
    expect(isPlaygroundRules({ kind: 'coin-rush', coins: [{ x: 0, y: 0, scale: 1.5 }] })).toBe(true)
    for (const scale of [0.49, 1.51, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(isPlaygroundRules({ kind: 'coin-rush', coins: [{ x: 0, y: 0, scale }] })).toBe(false)
    }
    expect(isPlaygroundRules({ kind: 'coin-rush', coins: [] })).toBe(false)
    expect(isDraftRules({ kind: 'coin-rush', coins: [] })).toBe(true)
    expect(isDraftRules({ kind: 'precision-jump', target: { x: 0, y: 0 }, unplaced: true })).toBe(true)
    expect(isPlaygroundRules({ kind: 'precision-jump', target: { x: 0, y: 0 }, unplaced: true })).toBe(false)
  })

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

  it('completes on the actual forward finish with a partial pickup count and unvisited gates', () => {
    const stage = soloStage()
    const run = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 0, y: 0 }, { x: 500, y: 0 }] })
    const pickup = run.step(withPlayer(stage, { x: 0, y: 0 }), COAST, RACE_TICK_SECONDS, RANDOM)
    expect(run.read().count).toBe(1)

    const finishGate = finishGateNumber(pickup.state)
    expect(finishGate).toBeGreaterThan(1)
    const crossed = run.step(approachGate(pickup.state, finishGate), COAST, RACE_TICK_SECONDS, RANDOM)

    expect(crossed.events.filter(event => event.type === 'race-finished')).toEqual([{ type: 'race-finished', reason: 'finished' }])
    expect(crossed.state.missedCheckpoint).toBeUndefined()
    expect(run.read()).toMatchObject({ count: 1, outcome: 'complete' })
    expect(crossed.state.phase).toBe('finished')
    expect(requireFixture(crossed.state.vehicles[0]).finishedAt).not.toBeNull()
  })

  it('collects a first coin on the finish stripe before completing the partial score', () => {
    const stage = soloStage()
    const finishIndex = pendingTimingGateIndex(stage, finishGateNumber(stage))
    const stripe = requireFixture(stage.path.points[finishIndex])
    const run = createPlaygroundRun({ kind: 'coin-rush', coins: [
      { x: stripe.x + COIN_RADIUS, y: stripe.y }, { x: stripe.x + COIN_RADIUS + 1, y: stripe.y },
    ] })
    const crossed = run.step(approachGate(stage, finishGateNumber(stage)), COAST, RACE_TICK_SECONDS, RANDOM)

    expect(run.read()).toMatchObject({ count: 1, collected: new Set([0]), outcome: 'complete' })
    expect(crossed.state.phase).toBe('finished')
  })

  it.each([-0.5, 0, 0.5])('only counts a final-tick pickup before the deadline, with a %f-unit offset', offset => {
    const duration = 5
    const approach = withPlayer({ ...soloStage(), elapsed: duration - RACE_TICK_SECONDS / 2 }, {
      x: 100, y: 0, angle: 0, speed: 180, vx: 180,
    })
    const end = requireFixture(stepRace(approach, COAST, RACE_TICK_SECONDS, RANDOM).state.vehicles[0])
    const start = requireFixture(approach.vehicles[0])
    const cutoffX = (start.x + end.x) / 2
    const run = createPlaygroundRun({
      kind: 'coin-rush', seconds: duration, coins: [{ x: cutoffX + COIN_RADIUS + offset, y: start.y }],
    }, COIN_DEADLINE_PROOF_VERSION)

    const frame = run.step(approach, COAST, RACE_TICK_SECONDS, RANDOM)
    expect(run.read()).toMatchObject({ count: offset < 0 ? 1 : 0, remaining: 0, outcome: offset < 0 ? 'complete' : 'timeout' })
    expect(frame.state.phase).toBe('finished')
  })

  it('finishes at a pre-deadline stripe and excludes pickups beyond it on the same tick', () => {
    const stage = soloStage()
    const stripe = requireFixture(stage.path.points.at(-1))
    const approach = approachGate({ ...stage, elapsed: 5 - RACE_TICK_SECONDS }, finishGateNumber(stage))
    const coins = [{ x: stripe.x + COIN_RADIUS, y: stripe.y }, { x: stripe.x + COIN_RADIUS + 1, y: stripe.y }]
    const rules = { kind: 'coin-rush', seconds: 5, coins } as const
    const withStripe = createPlaygroundRun(rules, COIN_DEADLINE_PROOF_VERSION, true)
    const withoutStripe = createPlaygroundRun(rules, COIN_DEADLINE_PROOF_VERSION, false)
    const legacy = createPlaygroundRun(rules)

    withStripe.step(approach, COAST, RACE_TICK_SECONDS, RANDOM)
    withoutStripe.step(approach, COAST, RACE_TICK_SECONDS, RANDOM)
    legacy.step(approach, COAST, RACE_TICK_SECONDS, RANDOM)
    expect(withStripe.read()).toMatchObject({ count: 1, collected: new Set([0]), outcome: 'complete' })
    expect(withoutStripe.read()).toMatchObject({ count: 2, collected: new Set([0, 1]), outcome: 'complete' })
    expect(legacy.read()).toMatchObject({ count: 0, outcome: 'timeout' })
  })

  it('keeps prior coins but excludes pickups reached after the deadline and before the stripe', () => {
    const stage = soloStage()
    const stripe = requireFixture(stage.path.points.at(-1))
    const run = createPlaygroundRun({ kind: 'coin-rush', seconds: 5, coins: [
      { x: 0, y: 0 }, { x: stripe.x + COIN_RADIUS, y: stripe.y },
    ] }, COIN_DEADLINE_PROOF_VERSION, true)
    run.step(withPlayer(stage, { x: 0, y: 0 }), COAST, RACE_TICK_SECONDS, RANDOM)
    run.step(approachGate({ ...stage, elapsed: 4.999 }, finishGateNumber(stage)), COAST, RACE_TICK_SECONDS, RANDOM)
    expect(run.read()).toMatchObject({ count: 1, collected: new Set([0]), remaining: 0, outcome: 'complete' })
  })

  it.each([3, COIN_DEADLINE_PROOF_VERSION] as const)('keeps driving when the first pickup occurs beyond a zero-coin crossing in proof v%i', version => {
    const stage = soloStage()
    const stripe = requireFixture(stage.path.points.at(-1))
    const run = createPlaygroundRun({ kind: 'coin-rush', coins: [
      { x: stripe.x + COIN_RADIUS + 1, y: stripe.y }, { x: 500, y: 300 },
    ] }, version, true)
    const crossed = run.step(approachGate(stage, finishGateNumber(stage)), COAST, RACE_TICK_SECONDS, RANDOM)
    expect(run.read()).toMatchObject({ count: 1, outcome: undefined })
    expect(crossed.state.phase).toBe('running')
  })

  it.each([1, 2] as const)('preserves legacy proof version %i finish behavior', version => {
    const stage = soloStage()
    const run = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 0, y: 0 }, { x: 500, y: 0 }] }, version)
    const pickup = run.step(withPlayer(stage, { x: 0, y: 0 }), COAST, RACE_TICK_SECONDS, RANDOM)
    const crossed = run.step(approachGate(pickup.state, finishGateNumber(pickup.state)), COAST, RACE_TICK_SECONDS, RANDOM)

    expect(run.read()).toMatchObject({ count: 1, outcome: undefined })
    expect(crossed.state.phase).toBe('running')
  })

  it('does not complete when the finish stripe is crossed in reverse or off the stripe', () => {
    const stage = soloStage()
    const finishIndex = pendingTimingGateIndex(stage, finishGateNumber(stage))
    const stripe = requireFixture(stage.path.points[finishIndex])
    const reverseRun = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 0, y: 0 }, { x: 500, y: 0 }] })
    reverseRun.step(withPlayer(stage, { x: 0, y: 0 }), COAST, RACE_TICK_SECONDS, RANDOM)
    const reverse = withPlayer(stage, { x: stripe.x + 2, y: stripe.y, pathIndex: finishIndex, angle: Math.PI, speed: 180, vx: -180 })
    const reversed = reverseRun.step(reverse, DRIVE, RACE_TICK_SECONDS, RANDOM)

    const offStripeRun = createPlaygroundRun({ kind: 'coin-rush', coins: [{ x: 0, y: 0 }, { x: 500, y: 0 }] })
    offStripeRun.step(withPlayer(stage, { x: 0, y: 0 }), COAST, RACE_TICK_SECONDS, RANDOM)
    const offStripe = offStripeRun.step(withPlayer(approachGate(stage, finishGateNumber(stage)), { y: 500 }), COAST,
      RACE_TICK_SECONDS, RANDOM)

    expect(requireFixture(reversed.state.vehicles[0]).x).toBeLessThan(stripe.x)
    expect(reverseRun.read().outcome).toBeUndefined()
    expect(reversed.state.phase).toBe('running')
    expect(offStripeRun.read().outcome).toBeUndefined()
    expect(offStripe.state.phase).toBe('running')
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
    const finalTick = createPlaygroundRun({ kind: 'coin-rush', seconds: 3, coins: [coin] }, COIN_DEADLINE_PROOF_VERSION)
    finalTick.step({ ...stuck, elapsed: 3 - RACE_TICK_SECONDS }, DRIVE, RACE_TICK_SECONDS, RANDOM)
    expect(finalTick.read()).toMatchObject({ count: 0, outcome: 'timeout' })
  })

  it('does not complete empty-handed at the finish or start a missed-checkpoint countdown', () => {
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
    expect(run.read()).toMatchObject({ count: 1, remaining: 0, outcome: 'complete' })
  })

  it('uses a custom duration through the exact 300 second cap', () => {
    const run = createPlaygroundRun({ kind: 'coin-rush', seconds: 300, coins: [{ x: 0, y: 0 }, { x: 200, y: 0 }] })
    const beforeLimit = withPlayer({ ...soloStage(), elapsed: 300 - 2 * RACE_TICK_SECONDS }, { x: 0, y: 0 })
    const lastLiveFrame = run.step(beforeLimit, COAST, RACE_TICK_SECONDS, RANDOM).state
    expect(run.read().remaining).toBeCloseTo(RACE_TICK_SECONDS, 10)
    expect(run.read().outcome).toBeUndefined()
    run.step({ ...lastLiveFrame, elapsed: 300 - RACE_TICK_SECONDS }, COAST, RACE_TICK_SECONDS, RANDOM)
    expect(run.read()).toMatchObject({ count: 1, remaining: 0, outcome: 'complete' })

    const emptyRun = createPlaygroundRun({ kind: 'coin-rush', seconds: 300, coins: [{ x: 500, y: 500 }] })
    const emptyBeforeLimit = { ...soloStage(), elapsed: 300 - RACE_TICK_SECONDS }
    emptyRun.step(emptyBeforeLimit, COAST, RACE_TICK_SECONDS, RANDOM)
    expect(emptyRun.read()).toMatchObject({ count: 0, remaining: 0, outcome: 'timeout' })
  })
})

describe('Precision Jump playground run', () => {
  it('uses target scale for the deterministic landing radius', () => {
    const target = { x: 340, y: 80 }
    const base = soloStage({ jump: true })
    const play = (scale: number) => {
      const run = createPlaygroundRun({ kind: 'precision-jump', target: { ...target, scale } })
      const lip = requireFixture(base.path.roadSurface.jumpLips[0])
      const position = { x: lip.center.x - 3, y: 0 }
      const support = base.path.roadSurface.at(lip.beforeIndex, position)
      let state = withPlayer(base, { ...position, z: support.height, pathIndex: lip.beforeIndex, structureRunId: support.structureRunId,
        angle: 0, speed: 180, vx: 180 })
      for (let tick = 0; tick < 180 && state.phase === 'running'; tick++) state = run.step(state, DRIVE, RACE_TICK_SECONDS, RANDOM).state
      return run.read().outcome
    }
    expect(play(0.5)).toBe('miss')
    expect(play(1.5)).toBe('complete')
    expect(isDraftRules({ kind: 'precision-jump', target: { x: 0, y: 0, scale: 0.5 } })).toBe(true)
    expect(isDraftRules({ kind: 'precision-jump', target: { x: 0, y: 0 }, unplaced: true, extra: true })).toBe(true)
    expect(isDraftRules({ kind: 'precision-jump', target: { x: 0, y: 0, scale: 2 }, unplaced: true })).toBe(false)
  })

  it('uses a custom duration through the exact 300 second cap', () => {
    const run = createPlaygroundRun({ kind: 'precision-jump', seconds: 300, target: { x: 100, y: 0 } })
    const beforeLimit = { ...soloStage(), elapsed: 300 - 2 * RACE_TICK_SECONDS }
    const lastLiveFrame = run.step(beforeLimit, COAST, RACE_TICK_SECONDS, RANDOM).state
    expect(run.read().remaining).toBeCloseTo(RACE_TICK_SECONDS, 10)
    expect(run.read().outcome).toBeUndefined()
    run.step({ ...lastLiveFrame, elapsed: 300 - RACE_TICK_SECONDS }, COAST, RACE_TICK_SECONDS, RANDOM)
    expect(run.read()).toMatchObject({ remaining: 0, outcome: 'timeout' })
  })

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
