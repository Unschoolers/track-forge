import { describe, expect, it, vi } from 'vitest'
import { RaceSession } from '@/application/race/raceSession'
import { LapTiming } from '@/application/race/lapTiming'
import type { RaceSetup, RaceTelemetry } from '@/application/race/raceSessionTypes'
import { asTrackId, type Track } from '@/domain/model'
import { stepRace, type RaceStep } from '@/domain/race/raceEngine'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { createPlayerTuning, PLAYER_TUNING_REVISION, resolvePlayerTuning } from '@/domain/race/playerTuning'
import type { RaceState } from '@/domain/race/raceState'
import { createAiDriverState } from '@/domain/race/ai/aiState'
import { stepAiVehicle } from '@/domain/race/ai/aiDriver'
import { raceVehicleContext } from '@/domain/race/raceVehicleStepper'
import { CAR_PHYSICS_SPECS, VEHICLE_TERRAIN_PHYSICS_SPECS } from '@/domain/race/vehiclePhysicsConfig'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { roadGateGeometry } from '@/domain/track/trackGeometry'

const circuit = createStarterTrack(asTrackId('training-circuit'), 1)
const stage: Track = {
  ...circuit, id: asTrackId('training-stage'), routeKind: 'point-to-point',
  points: Array.from({ length: 13 }, (_, i) => ({ x: i * 100, y: 0, surface: 'street' as const })),
  trees: [], recoveryCheckpoints: [],
}
const setup: RaceSetup = { car: 'blue', difficulty: 'normal', laps: 1, cupTraining: true }
const input = { steering: 0, throttle: 1, braking: false }

function harness(step?: RaceStep) {
  const scoreStore = { forTrack: vi.fn(() => []), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const ghostStore = { load: vi.fn(() => null), record: vi.fn(() => true) }
  const drivingTicks = vi.fn()
  const flushDrivingTime = vi.fn()
  const captureAppearance = vi.fn(() => ({ paint: 'factory' as const }))
  const session = new RaceSession({
    scoreStore, ghostStore, drivingTicks, flushDrivingTime, captureAppearance,
    random: { next: () => 0.5 },
    feedback: { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn() },
    ...(step ? { step } : {}),
  })
  return { session, scoreStore, ghostStore, drivingTicks, flushDrivingTime, captureAppearance }
}

/** Place the driver on the outgoing tangent immediately before the real finish stripe.
 * The real fixed-tick engine still sweeps and accepts the physical gate. */
function atCircuitFinish(state: RaceState) {
  const index = state.startPathIndex
  const gate = roadGateGeometry(state.path, index)
  const player = state.vehicles.find(vehicle => vehicle.player)
  if (!gate || !player) throw new Error('Missing training finish fixture')
  const { center, tangent } = gate
  const direction = state.reversed ? -1 : 1
  const tx = tangent.x * direction
  const ty = tangent.y * direction
  return {
    ...player, x: center.x - tx * 2, y: center.y - ty * 2,
    z: state.path.roadSurface.at(index, center).height,
    vx: tx * 240, vy: ty * 240, speed: 240, angle: Math.atan2(ty, tx),
    pathIndex: (index - direction + state.path.points.length) % state.path.points.length,
    nextSector: (state.timingGates?.length ?? 0) + 1,
    gridApproach: false,
  }
}

const crossCircuitFinish: RaceStep = (state, controls, dt, random) =>
  stepRace({ ...state, vehicles: [atCircuitFinish(state)] }, controls, dt, random)

function expectNoStorage(h: ReturnType<typeof harness>) {
  expect(h.scoreStore.forTrack).not.toHaveBeenCalled()
  expect(h.scoreStore.record).not.toHaveBeenCalled()
  expect(h.ghostStore.load).not.toHaveBeenCalled()
  expect(h.ghostStore.record).not.toHaveBeenCalled()
  expect(h.captureAppearance).not.toHaveBeenCalled()
  expect(h.drivingTicks).not.toHaveBeenCalled()
  expect(h.flushDrivingTime).not.toHaveBeenCalled()
}

describe('local Cup training session', () => {
  it('keeps crossing real circuit finish gates longer than ordinary race limits without restarting the car', () => {
    const h = harness(crossCircuitFinish)
    const { session } = h
    const playerTuning = createPlayerTuning({ revision: PLAYER_TUNING_REVISION,
      allocation: { ...DEFAULT_PLAYER_BUILDS.blue, speed: 8, acceleration: 2 } })
    session.start(circuit, { ...setup, playerTuning })
    expect(session.snapshot().setup?.playerTuning).toEqual(playerTuning)
    expect(session.snapshot().state?.playerPhysics).toEqual(resolvePlayerTuning(setup.car, playerTuning))
    session.setStartGate(() => true)
    expect(session.snapshot().setup).toMatchObject({ mode: 'time-trial', cupTraining: true, laps: 1 })
    expect(session.snapshot().state?.vehicles).toHaveLength(1)
    const runId = session.snapshot().runId
    session.advance(3.7, input)
    for (let lap = 1; lap <= 12; lap++) {
      session.advance(1 / 60, input)
      const snapshot = session.snapshot()
      expect(snapshot.runId).toBe(runId)
      expect(snapshot.state?.phase).toBe('running')
      expect(snapshot.result).toBeNull()
      expect(snapshot.state?.vehicles[0]).toMatchObject({ lap, finishedAt: null })
      expect(snapshot.telemetry.totalLaps).toBe(lap + 2)
      expect(snapshot.telemetry.lastLapTime).toBeGreaterThan(0)
    }
    const best = session.snapshot().telemetry.bestLapTime
    expect(best).toBeGreaterThan(0)
    expect(session.ghostAvailability(circuit, setup)).toEqual({ kind: 'none' })
    expect(session.ghostTime(circuit, setup)).toBeNull()
    expect(session.creatorGhostChallenge(circuit, setup, true)).toBeNull()
    expect(session.diagnosticsReport()).toBeNull()
    expect(session.proofCaptureResult()).toBeNull()
    session.setPaused(true)
    session.restart()
    expect(session.snapshot().telemetry).toMatchObject({ lap: 0, bestLapTime: best, trainingLapGap: null })
    expect(session.snapshot().runId).not.toBe(runId)
    session.abandon()
    expect(session.snapshot().result).toMatchObject({ practiceOnly: true, outcome: 'abandoned', newRecord: false, highScores: [] })
    session.stop()
    session.start(circuit, setup)
    expect(session.snapshot().telemetry.bestLapTime).toBeNull()
    session.destroy()
    expectNoStorage(h)
  })

  it('drives three complete Starter Circuit laps with stock player physics and no resets', () => {
    const h = harness()
    const { session } = h
    session.start(circuit, { ...setup, difficulty: 'hard' })
    session.setStartGate(() => true)
    session.advance(3.7, { ...input, throttle: 0 })
    const runId = session.snapshot().runId
    const stock = { car: CAR_PHYSICS_SPECS.blue, terrain: VEHICLE_TERRAIN_PHYSICS_SPECS.blue }
    const dt = 1 / 60
    const random = { next: () => 0.5 }
    let pilot = createAiDriverState(0)
    let controls = input
    const laps: RaceTelemetry[] = []
    // Existing offline AI planner only supplies driver input. The ordinary
    // session and real player integrator run every tick, without state injection.
    for (let i = 0; i < 60 * 60; i++) {
      const race = session.snapshot().state
      const player = race?.vehicles[0]
      if (!race || !player) throw new Error('Missing training driver')
      stepAiVehicle({ ...player, ai: pilot }, race.path, { ahead: null, nearby: [] }, race.difficulty, {
        deltaSeconds: dt, random, reversed: race.reversed, resolvedContext: raceVehicleContext(race, player),
        playerPlan: { physics: stock, receive(nextControl, nextPilot) { controls = nextControl; pilot = nextPilot } },
      })
      session.advance(dt, controls)
      const snapshot = session.snapshot()
      if (snapshot.telemetry.lap > (laps.at(-1)?.lap ?? 0)) laps.push(snapshot.telemetry)
      if (laps.length === 3 || snapshot.result) break
    }
    expect(laps).toHaveLength(3)
    let best: number | null = null
    for (const lap of laps) {
      const duration = lap.lastLapTime
      if (duration == null) throw new Error('Missing completed lap time')
      expect(duration).toBeGreaterThan(0)
      expect(lap.trainingLapGap).toBe(best === null ? null : duration - best)
      best = Math.min(best ?? duration, duration)
      expect(lap.bestLapTime).toBe(best)
    }
    const final = session.snapshot()
    expect(final).toMatchObject({ runId, playerRecovered: false, playerRecoveryRevision: 0, result: null })
    expect(final.state).toMatchObject({ phase: 'running', totalLaps: 5, vehicles: [{ lap: 3, finishedAt: null }] })
    expect(final.state?.playerPhysics).toBeUndefined()
    session.destroy()
    expectNoStorage(h)
  })

  it('finishes an open stage normally and preserves the session best across stage retries', () => {
    const h = harness()
    const { session } = h
    session.start(stage, { ...setup, laps: 3 })
    expect(session.snapshot().state?.totalLaps).toBe(1)
    session.advance(3.7, input)
    for (let i = 0; i < 3600 && !session.snapshot().result; i++) session.advance(1 / 60, input)
    const finish = session.snapshot()
    expect(finish.result).toMatchObject({ practiceOnly: true, outcome: 'finished', newRecord: false, highScores: [] })
    expect(finish.telemetry.lastLapTime).toBeGreaterThan(0)
    expect(finish.telemetry.trainingLapGap).toBeNull()
    const best = finish.telemetry.bestLapTime
    session.restart()
    expect(session.snapshot().telemetry.bestLapTime).toBe(best)
    session.advance(3.7, input)
    for (let i = 0; i < 3600 && !session.snapshot().result; i++) session.advance(1 / 60, input)
    expect(session.snapshot().telemetry.trainingLapGap).toBeCloseTo(0)
    expect(session.diagnosticsReport()).toBeNull()
    expect(session.proofCaptureResult()).toBeNull()
    expect(session.creatorGhostChallenge(stage, setup, true)).toBeNull()
    session.destroy()
    expectNoStorage(h)
  })

  it('does not credit a lap if the same tick ends in water', () => {
    const step: RaceStep = (state, controls, dt, random) => {
      const crossed = crossCircuitFinish(state, controls, dt, random)
      return { ...crossed, state: { ...crossed.state, phase: 'finished' },
        events: [...crossed.events, { type: 'race-finished', reason: 'water' }] }
    }
    const h = harness(step)
    h.session.start(circuit, setup)
    h.session.advance(3.7, input)
    h.session.advance(1 / 60, input)
    expect(h.session.snapshot().result).toMatchObject({ practiceOnly: true, outcome: 'water', playerTime: null })
    expect(h.session.snapshot().telemetry).toMatchObject({ lastLapTime: null, bestLapTime: null, trainingLapGap: null })
    h.session.destroy()
    expectNoStorage(h)
  })

  it('rejects mixed official/private practice or invalid lap-count training setups', () => {
    const { session } = harness()
    expect(() => session.start(circuit, { ...setup, cupPractice: true })).toThrow('Invalid Cup Training setup.')
    expect(() => session.start(circuit, { ...setup, laps: Infinity })).toThrow('Invalid Cup Training setup.')
    expect(session.snapshot().setup).toBeNull()
    session.destroy()
  })
})

it('keeps training timing bounded with signed deltas against the previous best and invalidates recovered laps', () => {
  const timing = new LapTiming(undefined, 2, { bestLap: null })
  timing.accept(0, 1, 4)
  timing.accept(0, 2, 10)
  expect(timing.trainingLapGap).toBeNull()
  timing.accept(1, 1, 14)
  timing.accept(1, 2, 19)
  expect(timing.trainingLapGap).toBe(-1)
  timing.accept(2, 1, 25)
  timing.accept(2, 2, 31)
  expect(timing.trainingLapGap).toBe(3)
  timing.recover()
  expect(timing.currentLap(32)).toBeNull()
  expect(timing.trainingLapGap).toBeNull()
  timing.accept(3, 1, 35)
  timing.accept(3, 2, 38)
  expect(timing.lastLap).toBeNull()
  expect(timing.bestLap).toBe(9)
  for (let lap = 4; lap < 200; lap++) {
    timing.accept(lap, 1, 38 + (lap - 4) * 8 + 4)
    timing.accept(lap, 2, 38 + (lap - 4) * 8 + 8)
  }
  expect(timing.bestLap).toBe(8)
  expect(timing.accepted).toHaveLength(2)
  expect(timing.splits).toHaveLength(0)
  expect(timing.complete(200)).toBeUndefined()
})
