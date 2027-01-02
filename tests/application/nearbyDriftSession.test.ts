import { describe, expect, it, vi } from 'vitest'
import { RaceSession } from '@/application/race/raceSession'
import { DRIFT_HALF_WIDTH } from '@/domain/race/driftCourse'
import { DriftTrial } from '@/domain/race/driftTrial'
import { circuit, driftTrack, sprint } from '@/domain/race/driftLayouts'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import type { DriverInput } from '@/domain/race/raceState'
import { gridPositionsForPlayer, NEARBY_START_GRID_SIZE } from '@/domain/race/startGrid'
import { driftSprintInputs } from '../fixtures/driftInputs'

const GO_AT = 10_000
const FINISH_TICK = 605
const NO_INPUT: DriverInput = { steering: 0, throttle: 0, braking: false }

function startSession(layout = sprint, slot?: number, reversed = false) {
  let now = GO_AT - 4_000
  const trial = new DriftTrial(layout.seconds)
  const nearby = { update: vi.fn(), remotePoses: () => [], recovered: vi.fn(), finish: vi.fn(), captureFinalFrame: vi.fn() }
  const scoreStore = { forTrack: vi.fn(() => []), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const ghostStore = { load: vi.fn(() => null), record: vi.fn(() => true) }
  const race = new RaceSession({ nearby, scoreStore, ghostStore, monotonicNow: () => now, random: { next: () => 0.5 },
    feedback: { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() } })
  const track = { ...driftTrack(layout), start: { ratio: 0, reversed } }
  race.start(track, { mode: 'nearby', car: 'blue', difficulty: 'normal', laps: layout.laps, driftTrial: trial,
    ...(slot === undefined ? {} : { gridPositions: gridPositionsForPlayer(slot) }) })
  return { race, trial, nearby, scoreStore, ghostStore, advance(elapsed: number, input: DriverInput, delta = RACE_TICK_SECONDS) {
    now = GO_AT + elapsed * 1000
    race.advance(delta, input)
  } }
}

function replayBeforeTick(session: ReturnType<typeof startSession>, stopAt: number): DriverInput {
  let tick = 1
  for (const [ticks, steering, brakingTicks] of driftSprintInputs) {
    for (let segmentTick = 0; segmentTick < ticks; segmentTick += 1) {
      const input = { steering, throttle: 1, braking: segmentTick < brakingTicks }
      if (tick === stopAt) return input
      session.advance(tick * RACE_TICK_SECONDS, input)
      tick += 1
    }
  }
  throw new Error('Replay ended before requested tick')
}

describe('Nearby Drift session', () => {
  it.each([
    { label: 'sprint', layout: sprint, reversed: false },
    { label: 'circuit', layout: circuit, reversed: false },
    { label: 'reversed circuit', layout: circuit, reversed: true },
  ])('holds eight distinct host-assigned pads at gate zero through GO on a $label', ({ layout, reversed }) => {
    const lanes = []
    for (let slot = 0; slot < NEARBY_START_GRID_SIZE; slot++) {
      const session = startSession(layout, slot, reversed)
      const { race, trial } = session
      const { course, driver } = trial.read()
      const gate = course.gates[0]
      if (!gate) throw new Error('Missing Drift start gate')
      const dx = driver.x - gate.center.x
      const dy = driver.y - gate.center.y
      const lane = dy * gate.tangent.x - dx * gate.tangent.y
      expect(dx * gate.tangent.x + dy * gate.tangent.y).toBeCloseTo(0)
      expect(Math.abs(lane)).toBeLessThan(DRIFT_HALF_WIDTH)
      lanes.push(Math.round(lane))
      race.scheduleNearbyStart(GO_AT)
      session.advance(0, NO_INPUT)
      expect(race.snapshot().state?.vehicles[0]).toMatchObject({ x: driver.x, y: driver.y, gridApproach: false })
      expect(trial.read().ticks).toBe(0)
      session.advance(RACE_TICK_SECONDS, { ...NO_INPUT, throttle: 1 })
      expect(trial.read().progress).toMatchObject({ attached: true, inBounds: true, gate: 0, lap: 1 })
      race.resetPlayer()
      expect(trial.read().driver).toMatchObject(gate.center)
      race.destroy()
    }
    expect(lanes).toEqual([-27, 27, -63, 63, -9, 9, -45, 45])
  })

  it('keeps every pad inside the cones when the circuit starts on a bend', () => {
    const bend = { ...circuit, points: [...circuit.points.slice(3), ...circuit.points.slice(0, 3)] }
    for (let slot = 0; slot < NEARBY_START_GRID_SIZE; slot++) {
      const session = startSession(bend, slot)
      session.race.scheduleNearbyStart(GO_AT)
      session.advance(0, NO_INPUT)
      for (let tick = 1; tick <= 30; tick++) {
        session.advance(tick * RACE_TICK_SECONDS, { ...NO_INPUT, throttle: 1 })
        expect(session.trial.read().progress.inBounds).toBe(true)
      }
      expect(session.trial.read()).toMatchObject({
        progress: { attached: true, gate: 0, lap: 1 }, score: { banked: 0, pending: 0 },
      })
      session.race.destroy()
    }
  })

  it('waits for synchronized GO, sends banked points, and finishes without writing records', () => {
    const session = startSession()
    const { race, trial, nearby, scoreStore, ghostStore } = session
    session.advance(1, NO_INPUT)
    expect(trial.read().ticks).toBe(0)
    race.scheduleNearbyStart(GO_AT)
    session.advance(0, NO_INPUT)
    expect(race.snapshot().state?.vehicles).toHaveLength(1)
    expect(trial.read().ticks).toBe(0)

    const input = replayBeforeTick(session, FINISH_TICK)
    const { state } = race.snapshot()
    expect(nearby.update).toHaveBeenLastCalledWith(state?.vehicles[0], state, trial.read().score.banked)
    session.advance(FINISH_TICK * RACE_TICK_SECONDS, input)
    const { result, telemetry } = race.snapshot()
    const fraction = trial.read().progress.finishFraction
    if (fraction === undefined) throw new Error('Missing swept finish')
    expect(result).toMatchObject({ outcome: 'finished', mode: 'nearby', newRecord: false, highScores: [] })
    expect(result?.playerTime).toBeCloseTo((FINISH_TICK - 1 + fraction) * RACE_TICK_SECONDS, 10)
    expect(telemetry.elapsed).toBe(result?.playerTime)
    expect(nearby.finish).toHaveBeenCalledExactlyOnceWith(result?.playerTime, 1130)
    expect(nearby.captureFinalFrame).toHaveBeenCalledOnce()
    expect(scoreStore.forTrack).not.toHaveBeenCalled()
    expect(scoreStore.record).not.toHaveBeenCalled()
    expect(ghostStore.record).not.toHaveBeenCalled()
  })

  it.each([0.002, 0, -0.002])('uses a swept finish margin of %s seconds during capped catch-up', (margin) => {
    const reference = startSession()
    reference.race.scheduleNearbyStart(GO_AT)
    const referenceInput = replayBeforeTick(reference, FINISH_TICK)
    reference.advance(FINISH_TICK * RACE_TICK_SECONDS, referenceInput)
    const referenceTime = reference.race.snapshot().result?.playerTime
    if (referenceTime == null) throw new Error('Missing reference finish')

    const session = startSession()
    const { race, trial, nearby } = session
    race.scheduleNearbyStart(GO_AT)
    const input = replayBeforeTick(session, FINISH_TICK)
    const scoreBefore = trial.read().score.banked
    const dropped = sprint.seconds - referenceTime - margin
    const wallElapsed = (FINISH_TICK - 1) * RACE_TICK_SECONDS + dropped + 0.25
    session.advance(wallElapsed, input, dropped + 0.25)
    const { result, telemetry } = race.snapshot()
    if (margin > 0) {
      expect(result?.playerTime).toBeCloseTo(sprint.seconds - margin, 10)
      expect(nearby.finish).toHaveBeenCalledExactlyOnceWith(result?.playerTime, 1130)
    } else {
      expect(result).toMatchObject({ outcome: 'timeout', playerTime: null })
      expect(telemetry.elapsed).toBe(sprint.seconds)
      expect(trial.read()).toMatchObject({ status: 'dnf', score: { banked: scoreBefore, pending: 0 } })
      expect(nearby.finish).toHaveBeenCalledExactlyOnceWith(null)
    }
  })

  it('charges suspended wall time, expires at zero, and never sends a late score', () => {
    const session = startSession()
    const { race, trial, nearby } = session
    race.scheduleNearbyStart(GO_AT)
    const input = replayBeforeTick(session, 105)
    const almostDone = sprint.seconds - 0.004
    session.advance(almostDone, input)
    expect(race.snapshot().telemetry.elapsed).toBeCloseTo(almostDone, 10)
    const before = trial.read()
    nearby.update.mockClear()

    session.advance(sprint.seconds, NO_INPUT, 0.004)
    session.advance(sprint.seconds + 1, input)
    expect(race.snapshot().result).toMatchObject({ outcome: 'timeout', playerTime: null })
    expect(trial.read()).toMatchObject({ status: 'dnf', ticks: before.ticks, score: { banked: before.score.banked, pending: 0 } })
    expect(nearby.update).not.toHaveBeenCalled()
    expect(nearby.finish).toHaveBeenCalledExactlyOnceWith(null)
  })

  it('retains all physics time across normal 120 Hz frame jitter', () => {
    const session = startSession()
    const { race, trial } = session
    race.scheduleNearbyStart(GO_AT)
    session.advance(0, NO_INPUT)
    const frames = 120
    for (let frame = 1; frame < frames; frame += 1) {
      const jitter = frame % 2 === 0 ? -0.002 : 0.002
      session.advance(frame / frames + jitter, NO_INPUT, 1 / frames)
    }
    session.advance(1, NO_INPUT, 1 / frames)
    expect(trial.read().ticks).toBe(60)
    expect(race.snapshot().state?.elapsed).toBeCloseTo(1, 10)
    expect(race.snapshot().telemetry.elapsed).toBeCloseTo(1, 10)
  })
})
