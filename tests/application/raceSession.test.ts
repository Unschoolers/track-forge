import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { createPlayerTuning, PLAYER_TUNING_REVISION } from '@/domain/race/playerTuning'
import { raceCategory } from '@/application/race/raceRecords'
import { describe, expect, it, vi } from 'vitest'
import type { ScoreEntry, ScoreStore } from '@/application/ports/storage'
import { prepareArcadeAttempt } from '@/application/playground/arcadeRun'
import { starterLevel } from '@/domain/playground/levels'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { RaceSession } from '@/application/race/raceSession'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import { simulateReplay } from '../../apps/api/validation/race-verifier'
import { TUNED_CUP_TUNING_REVISION } from '@/domain/race/weeklyCupConfiguration'
import { decodeControls, type ReplaySetup } from '@/domain/race/replayContract'
import { asTrackId, CAR_IDS, SURFACE_IDS } from '@/domain/model'
import { freezeCupCourse } from '@/domain/race/remoteCupCourse'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { stepRace, type RaceStep } from '@/domain/race/raceEngine'
import type { FeedbackPort } from '@/application/ports/feedback'
import type { RaceState } from '@/domain/race/raceState'
import { roadGateGeometry } from '@/domain/track/trackGeometry'

const track = createStarterTrack(asTrackId('session-track'), 1)
const setup = {
  car: 'blue' as const,
  difficulty: 'normal' as const,
  laps: 3,
}
const noInput = { steering: 0, throttle: 1, braking: false }

// Physical approach on the same outgoing tangent used by the finish gate.
function finishApproach(state: RaceState) {
  const index = state.startPathIndex
  const gate = roadGateGeometry(state.path, index)
  if (!gate) throw new Error('Missing finish geometry')
  const { center: line, tangent } = gate
  const tx = tangent.x * (state.reversed ? -1 : 1)
  const ty = tangent.y * (state.reversed ? -1 : 1)
  return {
    x: line.x - tx * 2, y: line.y - ty * 2,
    z: state.path.roadSurface.at(index, line).height,
    vx: tx * 240, vy: ty * 240, speed: 240, angle: Math.atan2(ty, tx),
    pathIndex: (index + (state.reversed ? 1 : -1) + state.path.points.length) % state.path.points.length,
    nextSector: (state.timingGates?.length ?? 0) + 1,
  }
}

function createFeedback(): FeedbackPort {
  return {
    unlock: vi.fn(),
    setEnabled: vi.fn(),
    handle: vi.fn(),
    silenceContinuous: vi.fn(),
    destroy: vi.fn(),
  }
}

function createScoreStore() {
  const scores: ScoreEntry[] = []
  const store: ScoreStore = {
    forTrack: () => [...scores].sort((left, right) => left.time - right.time),
    record: vi.fn((_trackId, score) => {
      scores.push(score)
      return true
    }),
    removeTrack: vi.fn(() => true),
  }
  return { store, scores }
}

const finishFirstVehicle: RaceStep = (state) => ({
  state: { ...state, phase: 'finished', vehicles: state.vehicles.map((vehicle, index) => ({
    ...vehicle, finishedAt: index === 0 ? 12.5 : vehicle.finishedAt,
  })) },
  events: [{ type: 'race-finished', reason: 'finished' }],
})

function runToFirstTick(session: RaceSession) {
  session.start(track, setup)
  session.advance(3.7, noInput)
  session.advance(0.02, noInput)
}

describe('RaceSession', () => {
  it('renders an explicit verified Cup ghost without loading a local ghost or changing proof capture', () => {
    const { store } = createScoreStore()
    const ghost = { car: 'blue' as const, time: 1, frames: [
      { t: 0, x: 0, y: 0, z: 0, angle: 0, structureRunId: null },
      { t: 1, x: 20, y: 0, z: 0, angle: 0, structureRunId: null },
    ] }
    const ghostStore = { load: vi.fn(() => ghost), record: vi.fn(() => true) }
    const session = new RaceSession({ scoreStore: store, ghostStore, feedback: createFeedback(), random: { next: () => 0.5 } })
    const proof = { car: 'blue' as const, laps: 1, seed: 123, cup: {
      attemptId: '11111111-1111-4111-8111-111111111111', revision: 'a'.repeat(64),
      roundIndex: 0, lighting: track.lighting, weather: 'clear' as const,
    } }
    session.startProofCapture(track, proof, { run: ghost, name: 'Leader' })
    expect(session.snapshot().ghostOrigin).toBe('weekly')
    expect(session.snapshot().ghostTime).toBe(1)
    expect(session.proofCaptureResult()).toEqual({ status: 'recording' })
    session.startProofCapture(track, proof)
    expect(session.snapshot().ghostTime).toBeUndefined()
    expect(ghostStore.load).not.toHaveBeenCalled()
    session.destroy()
  })
  it('freezes an abandoned race without saving a score or ghost or emitting finish feedback', () => {
    const { store } = createScoreStore()
    const feedback = createFeedback()
    const ghostStore = { load: vi.fn(() => null), record: vi.fn(() => true) }
    const session = new RaceSession({ scoreStore: store, ghostStore, feedback, random: { next: () => 0.5 } })
    session.start(track, setup)
    session.setPaused(true)
    session.abandon()
    const terminal = session.snapshot()
    expect(terminal.result).toMatchObject({ outcome: 'abandoned', playerTime: null, newRecord: false })
    expect(terminal.state).toMatchObject({ phase: 'finished', paused: true })
    session.abandon()
    session.advance(1, noInput)
    expect(session.snapshot()).toBe(terminal)
    expect(store.record).not.toHaveBeenCalled()
    expect(ghostStore.record).not.toHaveBeenCalled()
    expect(feedback.handle).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'finish' }))
    session.restart()
    expect(session.snapshot().result).toBeNull()
    session.destroy()
  })
  const parityCases = CAR_IDS.flatMap(car => SURFACE_IDS.map(surface => ({ car, surface })))
  it.each(parityCases)('matches server physics for $car on $surface with mixed frame cadence', async ({ car, surface }) => {
    const content = JSON.stringify({ format: 'trackforge-track', formatVersion: 1,
      track: { id: 'straight', name: 'Straight stage', routeKind: 'point-to-point', version: 8,
        points: Array.from({ length: 13 }, (_, i) => ({ x: i * 100, y: 0, surface })),
        trees: [], terrain: { cellSize: 32, cells: [] } } })
    const parsed = await parseSharedTrackImport(content)
    if (!parsed.ok) throw new Error(parsed.message)
    const session = new RaceSession({ scoreStore: createScoreStore().store,
      random: { next: () => 0.5 }, feedback: createFeedback() })
    const replaySetup = { car, laps: 1, seed: 123 }
    session.startProofCapture(parsed.track, replaySetup)
    session.advance(3.7, noInput)
    for (let i = 0; i < 7200 && !session.snapshot().result; i++) {
      session.advance(i % 2 === 0 ? 1 / 30 : 1 / 120, noInput)
    }
    const snapshot = session.snapshot()
    const captured = session.proofCaptureResult()
    if (captured?.status !== 'complete') throw new Error(`Incomplete parity proof: ${JSON.stringify(captured)}`)
    const verified = await simulateReplay(content, replaySetup, captured.controls)
    if (!verified.finished) throw new Error(verified.reason)
    expect(snapshot.result?.outcome).toBe('finished')
    expect(verified.ticks).toBe(snapshot.state?.tick)
    expect(verified.ticks).toBe(decodeControls(captured.controls).ticks)
    expect(verified.timeMicros).toBe(Math.round((snapshot.result?.playerTime ?? 0) * 1_000_000))
    const player = snapshot.state?.vehicles.find(vehicle => vehicle.player)
    if (!player) throw new Error('Missing client finish pose')
    expect(verified.frames.at(-1)).toMatchObject({ x: player.x, y: player.y, z: player.z, angle: player.angle })
  })

  it.each([false, true])('captures a lossless run across frame boundaries, pause and accepted recovery (tuned Cup=%s)', async tuned => {
    const content = JSON.stringify({ format: 'trackforge-track', formatVersion: 1,
      track: { id: 'straight', name: 'Straight stage', routeKind: 'point-to-point', version: 8,
        points: Array.from({ length: 13 }, (_, i) => ({ x: i * 100, y: 0, surface: 'street' })),
        trees: [], terrain: { cellSize: 32, cells: [] } } })
    const parsed = await parseSharedTrackImport(content)
    if (!parsed.ok) throw new Error(parsed.message)
    const course = tuned ? freezeCupCourse(parsed.track, `official-event-${'c'.repeat(64)}`) : parsed.track
    const replayContent = tuned ? JSON.stringify(course) : content
    const { store } = createScoreStore()
    const random = { next: vi.fn(() => 0.5) }
    const session = new RaceSession({ scoreStore: store, random, feedback: createFeedback() })
    const replaySetup: ReplaySetup = { car: 'blue', laps: 1, seed: 123,
      ...(tuned ? { cup: { attemptId: '11111111-1111-4111-8111-111111111111', revision: 'a'.repeat(64), roundIndex: 0,
        lighting: course.lighting, weather: 'clear' }, playerTuning: createPlayerTuning({ revision: TUNED_CUP_TUNING_REVISION,
        allocation: { ...DEFAULT_PLAYER_BUILDS.blue, speed: 8, acceleration: 2 } }) } : {}) }
    session.startProofCapture(course, replaySetup)
    expect(session.snapshot().setup).toMatchObject({ car: 'blue', difficulty: 'normal', mode: 'time-trial', laps: 1 })
    expect(session.snapshot().setup?.playerTuning).toEqual(replaySetup.playerTuning)
    expect(session.snapshot().state?.vehicles).toHaveLength(1)
    expect(session.proofCaptureResult()).toEqual({ status: 'recording' })
    expect(session.snapshot().playerRecovered).toBe(false)
    session.resetPlayer()
    expect(session.snapshot().playerRecovered).toBe(false)
    session.advance(3.7, noInput)
    for (let i = 0; i < 45; i++) session.advance(1 / 60, noInput)
    session.setPaused(true)
    const tick = session.snapshot().state?.tick
    session.advance(1, noInput)
    session.resetPlayer()
    expect(session.snapshot().state?.tick).toBe(tick)
    session.setPaused(false)
    session.resetPlayer()
    session.resetPlayer() // ignored while recovery is already pending in physics
    expect(session.snapshot().playerRecovered).toBe(true)
    for (let i = 0; i < 3600 && !session.snapshot().result; i++) {
      session.advance(i % 2 === 0 ? 1 / 30 : 1 / 120, noInput)
    }
    const captured = session.proofCaptureResult()
    expect(session.snapshot().result?.outcome).toBe('finished')
    if (captured?.status !== 'complete') throw new Error(`Missing completed proof: ${JSON.stringify(captured)}`)
    const decoded = decodeControls(captured.controls)
    expect(decoded.ticks).toBe(session.snapshot().state?.tick)
    expect(decoded.controls.filter(row => row[4] === 1)).toHaveLength(1)
    const verified = await simulateReplay(replayContent, replaySetup, captured.controls)
    if (!verified.finished) throw new Error(verified.reason)
    expect(verified.ticks).toBe(decoded.ticks)
    expect(verified.timeMicros).toBe(Math.round((session.snapshot().result?.playerTime ?? 0) * 1_000_000))
    expect(random.next).not.toHaveBeenCalled()
    session.restart()
    expect(session.proofCaptureResult()).toBeNull()
    session.startProofCapture(course, replaySetup)
    session.stop()
    expect(session.proofCaptureResult()).toBeNull()
  })

  it('exports before finishing, including during pause, without changing race state or writing scores', () => {
    const { store } = createScoreStore()
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback: createFeedback() })
    expect(session.diagnosticsReport()).toBeNull()
    session.start(track, setup)
    expect(session.diagnosticsReport()?.result).toBeNull()
    session.advance(3.7, noInput)
    session.advance(0.2, noInput)
    session.setPaused(true)
    const before = session.snapshot()
    const report = session.diagnosticsReport()
    expect(report?.result).toBeNull()
    expect(report?.frames.length).toBeGreaterThan(1)
    expect(session.snapshot()).toBe(before)
    expect(store.record).not.toHaveBeenCalled()
    session.setPaused(false)
    session.advance(0.2, noInput)
    expect(session.diagnosticsReport()?.frames.length).toBeGreaterThan(report?.frames.length ?? 0)
    session.stop()
    expect(session.diagnosticsReport()).toBeNull()
  })


  it('ranks tuned normal races with stock rivals, records build metadata and shares the car ghost', () => {
    const { store } = createScoreStore()
    const ghostStore = {
      load: vi.fn(() => ({ car: 'blue' as const, time: 10, frames: [] })),
      record: vi.fn(() => true),
    }
    const step: RaceStep = (state) => ({
      state: { ...state, phase: 'finished', vehicles: state.vehicles.map(vehicle =>
        vehicle.player ? { ...vehicle, finishedAt: 12 } : vehicle) },
      events: [{ type: 'race-finished', reason: 'finished' }],
    })
    const session = new RaceSession({ scoreStore: store, ghostStore, random: { next: () => 0.5 }, feedback: createFeedback(), step })
    const playerTuning = createPlayerTuning({ revision: PLAYER_TUNING_REVISION,
      allocation: { ...DEFAULT_PLAYER_BUILDS.blue, speed: 8, acceleration: 2 } })
    const tunedSetup = { ...setup, difficulty: 'hard' as const, mode: 'normal' as const, playerTuning }
    session.start(track, tunedSetup)
    expect(session.snapshot().state?.vehicles).toHaveLength(4)
    expect(session.snapshot().state?.playerPhysics).toBeDefined()
    expect(session.ghostTime(track, tunedSetup)).toBe(10)
    session.advance(3.7, noInput)
    session.advance(0.02, noInput)
    expect(session.snapshot().result).toMatchObject({ mode: 'normal', playerTuning,
      playerTime: 12, newRecord: true })
    expect(session.snapshot().result?.standings).toHaveLength(4)
    expect(store.record).toHaveBeenCalledWith(track.id, expect.objectContaining({ playerTuning, time: 12 }))
    expect(ghostStore.load).toHaveBeenCalled()
    expect(ghostStore.record).toHaveBeenCalledOnce()
    expect(ghostStore.record.mock.calls[0]).toEqual(expect.arrayContaining([track, expect.objectContaining({ playerTuning }), 12, expect.any(Array)]))
    session.restart()
    expect(session.snapshot().setup?.playerTuning).toEqual(playerTuning)
    expect(() => session.start(track, { ...tunedSetup, mode: 'nearby' })).toThrow()
  })

  it('runs a skin trial with rivals but no personal or shareable replay, record or proof', () => {
    const { store } = createScoreStore()
    const ghostStore = { load: vi.fn(() => null), record: vi.fn(() => true) }
    const session = new RaceSession({ scoreStore: store, ghostStore, feedback: createFeedback(), random: { next: () => 0.5 }, step: finishFirstVehicle })
    const trial = { ...setup, car: 'green', skinTrial: 'green:monster-truck' } as const
    session.start(track, trial)
    expect(session.snapshot().state?.vehicles).toHaveLength(4)
    expect(session.ghostAvailability(track, trial)).toEqual({ kind: 'none' })
    expect(session.ghostTime(track, trial)).toBeNull()
    session.advance(3.7, noInput)
    session.advance(0.02, noInput)
    expect(session.snapshot().result).toMatchObject({ practiceOnly: true, playerTime: 12.5, newRecord: false, highScores: [] })
    expect(session.proofCaptureResult()).toBeNull()
    expect(session.creatorGhostChallenge(track, trial, true)).toBeNull()
    expect(session.creatorGhostChallenge(track, trial)).toBeNull()
    expect(store.record).not.toHaveBeenCalled()
    expect(ghostStore.record).not.toHaveBeenCalled()
    expect(ghostStore.load).not.toHaveBeenCalled()
    session.destroy()
  })

  it('keeps Boost Practice solo and never loads or saves ranked scores or ghosts, including retry', () => {
    const scoreStore = {
      forTrack: vi.fn(() => [{ car: 'blue' as const, difficulty: 'normal' as const, time: 10, recordedAt: 1 }]),
      record: vi.fn(() => true), removeTrack: vi.fn(() => true),
    }
    const ghostStore = {
      load: vi.fn(() => ({ car: 'blue' as const, time: 10, frames: [] })),
      record: vi.fn(() => true),
    }
    const step: RaceStep = (state) => ({
      state: { ...state, phase: 'finished', vehicles: state.vehicles.map(vehicle =>
        vehicle.player ? { ...vehicle, finishedAt: 12 } : vehicle) },
      events: [{ type: 'race-finished', reason: 'finished' }],
    })
    const session = new RaceSession({ scoreStore, ghostStore, random: { next: () => 0.5 }, feedback: createFeedback(), step })
    const practiceSetup = { ...setup, mode: 'boost-practice' as const }
    session.start(track, practiceSetup)
    expect(session.snapshot().state?.vehicles).toHaveLength(1)
    expect(session.snapshot().setup).toMatchObject(practiceSetup)
    expect(session.snapshot().state?.driftBoostRules).toMatchObject({ revision: 'drift-boost-v1.1', enabled: true })
    session.advance(3.7, noInput)
    session.advance(0.02, noInput)
    expect(session.snapshot().result).toMatchObject({ mode: 'boost-practice', playerTime: 12, newRecord: false, highScores: [] })
    expect(session.snapshot().result?.ghostSaved).toBeUndefined()
    session.restart()
    expect(scoreStore.forTrack).not.toHaveBeenCalled()
    expect(scoreStore.record).not.toHaveBeenCalled()
    expect(ghostStore.load).not.toHaveBeenCalled()
    expect(ghostStore.record).not.toHaveBeenCalled()
  })

  it('routes boost ignition once when activation and return happen within a multi-tick frame', () => {
    const feedback = createFeedback()
    const observedRequests: boolean[] = []
    const step: RaceStep = (state, input, deltaSeconds) => {
      observedRequests.push(input.boostRequested ?? false)
      const phase = state.tick === 0 ? 'active' as const : 'returning' as const
      return {
        state: {
          ...state,
          tick: state.tick + 1,
          elapsed: state.elapsed + deltaSeconds,
          vehicles: state.vehicles.map((vehicle) => vehicle.player
            ? { ...vehicle, driftBoost: { phase, charge: 0, remainingTicks: phase === 'active' ? 60 : 24 } }
            : vehicle),
        },
        events: [],
      }
    }
    const session = new RaceSession({
      scoreStore: createScoreStore().store,
      random: { next: () => 0.5 },
      feedback,
      step,
    })
    session.start(track, { ...setup, mode: 'boost-practice' })

    // This frame consumes the 3.7 second countdown and advances multiple 60 Hz ticks.
    session.advance(4.4, { ...noInput, boostRequested: true })

    const ignitionEvents = vi.mocked(feedback.handle).mock.calls
      .map(([event]) => event)
      .filter((event) => event.type === 'boost-ignition')
    expect(session.snapshot().state?.tick).toBeGreaterThan(1)
    expect(ignitionEvents).toEqual([{ type: 'boost-ignition' }])
    expect(session.snapshot().state?.vehicles.find((vehicle) => vehicle.player)?.driftBoost?.phase).toBe('returning')
    expect(observedRequests[0]).toBe(true)
    expect(observedRequests.slice(1).every((requested) => !requested)).toBe(true)
  })

  it('does not cue when recovery cancels a boost before it becomes active', () => {
    const feedback = createFeedback()
    const step: RaceStep = (state, _input, deltaSeconds) => ({
      state: {
        ...state,
        tick: state.tick + 1,
        elapsed: state.elapsed + deltaSeconds,
        vehicles: state.vehicles.map((vehicle) => vehicle.player
          ? { ...vehicle, driftBoost: { phase: 'returning', charge: 0.4, remainingTicks: 24 } }
          : vehicle),
      },
      events: state.tick === 0
        ? [{ type: 'vehicle-recovered', vehicleId: 'player', reason: 'off-road', x: 0, y: 0, pathIndex: 0 }]
        : [],
    })
    const session = new RaceSession({
      scoreStore: createScoreStore().store,
      random: { next: () => 0.5 },
      feedback,
      step,
    })
    session.start(track, { ...setup, mode: 'boost-practice' })
    session.advance(4.4, noInput)

    const ignitionEvents = vi.mocked(feedback.handle).mock.calls
      .map(([event]) => event)
      .filter((event) => event.type === 'boost-ignition')
    expect(ignitionEvents).toEqual([])
    expect(session.snapshot().playerRecovered).toBe(true)
    session.restart()
    expect(session.snapshot().playerRecovered).toBe(false)
  })

  it('tracks every accepted player recovery without changing the race identity or counting rejected requests', () => {
    const step: RaceStep = (state, _input, deltaSeconds) => ({
      state: { ...state, tick: state.tick + 1, elapsed: state.elapsed + deltaSeconds },
      events: [0, 2].includes(state.tick)
        ? [{ type: 'vehicle-recovered', vehicleId: 'player', reason: 'off-road', x: 0, y: 0, pathIndex: 0 }]
        : [],
    })
    const session = new RaceSession({ scoreStore: createScoreStore().store,
      random: { next: () => 0.5 }, feedback: createFeedback(), step })
    session.start(track, setup)
    const runId = session.snapshot().runId
    session.resetPlayer()
    expect(session.snapshot().playerRecoveryRevision).toBe(0)
    session.advance(3.7, noInput)
    session.advance(1 / 60, noInput)
    expect(session.snapshot().playerRecoveryRevision).toBe(1)
    session.advance(1 / 60, noInput)
    expect(session.snapshot().playerRecoveryRevision).toBe(1)
    session.advance(1 / 60, noInput)
    expect(session.snapshot().playerRecoveryRevision).toBe(2)
    session.setPaused(true)
    session.resetPlayer()
    expect(session.snapshot().playerRecoveryRevision).toBe(2)
    session.setPaused(false)
    session.resetPlayer()
    expect(session.snapshot()).toMatchObject({ runId, playerRecovered: true, playerRecoveryRevision: 3 })
    session.resetPlayer()
    expect(session.snapshot().playerRecoveryRevision).toBe(3)
    session.restart()
    expect(session.snapshot()).toMatchObject({ playerRecovered: false, playerRecoveryRevision: 0 })
    expect(session.snapshot().runId).not.toBe(runId)
    session.destroy()
  })

  it('gives each rematch a fresh run identity without changing it during Nearby staging', () => {
    const { store } = createScoreStore()
    const session = new RaceSession({
      scoreStore: store,
      random: { next: () => 0.5 },
      feedback: createFeedback(),
      monotonicNow: () => 1_000,
    })
    const nearbySetup = { ...setup, mode: 'nearby' as const }
    session.start(track, nearbySetup)
    const firstRunId = session.snapshot().runId
    expect(firstRunId).toBeGreaterThan(0)

    session.advance(1, noInput)
    session.scheduleNearbyStart(5_000)
    expect(session.snapshot().runId).toBe(firstRunId)
    expect(session.snapshot().telemetry.waitingForStart).toBe(false)

    // Same track, same setup, same scene mode, but a new countdown handshake.
    session.start(track, nearbySetup)
    expect(session.snapshot().runId).toBe((firstRunId ?? 0) + 1)
    expect(session.snapshot().telemetry.waitingForStart).toBe(true)
  })

  it.each([[60, 0], [120, 0], [60, 1000], [120, 1000]] as const)(
    'timestamps Nearby laps and finishes at %i Hz with %i ms of unreported suspension',
    (hz, suspendedMs) => {
      const { store } = createScoreStore()
      const goAt = 10_000
      const tickSeconds = 1 / 60
      let now = goAt
      const finish = vi.fn()
      const step: RaceStep = (state, _input, dt) => {
        const tick = state.tick + 1
        const elapsed = state.elapsed + dt
        const done = tick === 9
        const player = state.vehicles.find(vehicle => vehicle.player)
        if (!player) throw new Error('Missing Nearby player')
        const crossing = tick === 1 || done
        const gate = (state.timingGates?.length ?? 0) + 1
        return {
          state: { ...state, tick, elapsed, phase: done ? 'finished' : 'running',
            vehicles: [{ ...player, finishedAt: done ? elapsed : null }] },
          events: crossing ? [{ type: 'gate-crossed', vehicleId: player.id, gate, lap: done ? 1 : 0,
            time: elapsed - (1 - (done ? 0.4 : 0.25)) * dt }] : [],
          ...(crossing ? { playerGateFractions: [done ? 0.4 : 0.25] } : {}),
        }
      }

      const session = new RaceSession({
        scoreStore: store, random: { next: () => 0.5 }, feedback: createFeedback(),
        monotonicNow: () => now, step,
        nearby: { update: vi.fn(), remotePoses: () => [], recovered: vi.fn(),
          finish, captureFinalFrame: vi.fn(), synchronizedElapsed: () => (now - goAt) / 1000 },
      })
      session.start(track, { ...setup, laps: 2, mode: 'nearby' }, goAt)
      session.advance(1 / hz, noInput)
      for (let i = 1; i <= hz / 10; i++) {
        now = goAt + i * 1000 / hz + (i === hz / 10 ? suspendedMs : 0)
        session.advance(1 / hz, noInput)
      }
      const telemetry = session.snapshot().telemetry
      expect(telemetry.elapsed).toBeCloseTo(0.1 + suspendedMs / 1000)
      expect(telemetry.latestSplit?.time).toBeCloseTo(tickSeconds * 0.25)
      expect(telemetry.currentLapTime).toBeCloseTo(0.1 + suspendedMs / 1000 - tickSeconds * 0.25)

      // A 320 ms hitch retains 250 ms of physics budget. The official finish
      // includes the 70 ms that physics dropped, and excludes the later ticks.
      now += 320
      session.advance(0.32, noInput)
      const expected = 0.07 + suspendedMs / 1000 + 8.4 * tickSeconds
      expect(session.snapshot().result?.playerTime).toBeCloseTo(expected)
      expect(session.snapshot().telemetry.latestSplit?.time).toBeCloseTo(expected)
      expect(finish).toHaveBeenCalledExactlyOnceWith(session.snapshot().result?.playerTime)
    },
  )

  it('sounds each displayed countdown cue once, including after pause and restart', () => {
    const { store } = createScoreStore()
    const feedback = createFeedback()
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback })
    const cues = () => vi.mocked(feedback.handle).mock.calls.map(([event]) => event)
      .filter((event) => event.type === 'countdown')
    session.start(track, setup)
    expect(cues()).toEqual([])
    session.advance(0, noInput)
    session.advance(0, noInput)
    session.setPaused(true)
    session.advance(1, noInput)
    expect(cues()).toEqual([])
    session.setPaused(false)
    session.advance(1, noInput)
    expect(cues()).toEqual([{ type: 'countdown', cue: 3 }])
    session.setPaused(true)
    session.advance(2, noInput)
    session.setPaused(false)
    session.advance(0.7, noInput)
    session.advance(1, noInput)
    session.advance(1, noInput)
    session.advance(0.1, noInput)
    expect(cues()).toEqual([3, 2, 1, 'go'].map((cue) => ({ type: 'countdown', cue })))
    session.restart()
    session.advance(0, noInput)
    expect(cues()).toHaveLength(4)
    session.advance(0.016, noInput)
    session.advance(0.016, noInput)
    expect(cues()).toEqual([3, 2, 1, 'go', 3].map((cue) => ({ type: 'countdown', cue })))
  })

  it('only sounds the cue displayed after a long countdown frame', () => {
    const { store } = createScoreStore()
    const feedback = createFeedback()
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback })
    session.start(track, setup)
    session.advance(3.7, noInput)
    expect(vi.mocked(feedback.handle).mock.calls.map(([event]) => event).filter((event) => event.type === 'countdown'))
      .toEqual([{ type: 'countdown', cue: 3 }, { type: 'countdown', cue: 'go' }])
  })

  it('defaults to the authored track lighting and captures an explicit override', () => {
    const { store } = createScoreStore()
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback: createFeedback() })
    session.start({ ...track, lighting: 'night' }, setup)
    expect(session.snapshot().setup?.lighting).toBe('night')
    session.start({ ...track, lighting: 'night' }, { ...setup, lighting: 'day' })
    expect(session.snapshot().setup?.lighting).toBe('day')
  })


  it('uses the moved reverse start for telemetry, standings, and results', () => {
    for (const terminal of [false, true]) {
      const { store } = createScoreStore()
      const step: RaceStep = (state) => ({
        state: {
          ...state,
          phase: terminal ? 'finished' : 'running',
          vehicles: state.vehicles.map((vehicle, index) => ({
            ...vehicle,
            pathIndex: (state.startPathIndex - (index === 0 ? 4 : 1) + state.path.points.length) % state.path.points.length,
          })),
        },
        events: terminal ? [{ type: 'race-finished', reason: 'water' }] : [],
      })
      const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback: createFeedback(), step })
      session.start({ ...track, start: { ratio: 0.35, reversed: true } }, setup)
      session.advance(3.7, noInput)
      session.advance(1 / 60, noInput)
      const snapshot = session.snapshot()
      expect(snapshot.telemetry.position).toBe(1)
      expect(snapshot.standings[0]?.id).toBe('player')
      if (terminal) {
        expect(snapshot.result?.playerPlace).toBe(1)
        expect(snapshot.result?.standings[0]?.id).toBe('player')
      }
    }
  })

  it('simulates equal wall time consistently across frame rates, including countdown overflow', () => {
    // Multi-tick, single-tick and fractional frames cover the three cadence classes.
    const snapshots = [10, 60, 120].map((hz) => {
      const { store } = createScoreStore()
      const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback: createFeedback() })
      session.start(track, setup)
      for (let frame = 0; frame < hz * 5; frame++) session.advance(1 / hz, noInput)
      const state = session.snapshot().state
      if (!state) throw new Error('Missing race state')
      return state
    })
    const reference = snapshots[0]?.vehicles[0]
    if (!reference) throw new Error('Missing player')
    for (const state of snapshots) {
      expect(state.elapsed).toBeCloseTo(1.3, 8)
      expect(state.tick).toBe(78)
      expect(state.vehicles[0]?.x).toBeCloseTo(reference.x, 8)
      expect(state.vehicles[0]?.y).toBeCloseTo(reference.y, 8)
    }
  })

  it('ignores invalid deltas and clears fractional running time on pause and restart', () => {
    const { store } = createScoreStore()
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback: createFeedback() })
    session.start(track, setup)
    for (const delta of [-1, NaN, Infinity]) session.advance(delta, noInput)
    expect(session.snapshot().telemetry.countdown).toBe(3.7)
    session.advance(3.7, noInput)
    session.advance(0.01, noInput)
    session.setPaused(true)
    session.setPaused(false)
    session.advance(0.01, noInput)
    expect(session.snapshot().telemetry.elapsed).toBe(0)
    session.restart()
    session.advance(3.7, noInput)
    session.advance(0.01, noInput)
    expect(session.snapshot().telemetry.elapsed).toBe(0)
    for (const delta of [-1, NaN, Infinity]) session.advance(delta, noInput)
    expect(session.snapshot().telemetry.elapsed).toBe(0)
  })

  it('consumes countdown overflow and limits running catch-up after a long stall', () => {
    const { store } = createScoreStore()
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback: createFeedback() })
    session.start(track, setup)
    session.advance(3.8, noInput)
    expect(session.snapshot().telemetry.elapsed).toBeCloseTo(0.1, 8)
    session.advance(10, noInput)
    expect(session.snapshot().telemetry.elapsed).toBeCloseTo(0.35, 8)
  })

  it('publishes and updates continuous feedback once for a multi-step frame', () => {
    const { store } = createScoreStore()
    const feedback = createFeedback()
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback })
    const listener = vi.fn()
    session.subscribe(listener)
    session.start(track, setup)
    session.advance(3.7, noInput)
    listener.mockClear()
    vi.mocked(feedback.handle).mockClear()
    session.advance(0.1, noInput)
    expect(listener).toHaveBeenCalledOnce()
    expect(vi.mocked(feedback.handle).mock.calls.filter(([event]) => event.type === 'engine')).toHaveLength(1)
    expect(vi.mocked(feedback.handle).mock.calls.filter(([event]) => event.type === 'surface')).toHaveLength(1)
    expect(feedback.handle).toHaveBeenCalledWith(expect.objectContaining({ type: 'tire-slip', strength: 0 }))
    expect(feedback.handle).toHaveBeenCalledWith(expect.objectContaining({ type: 'rival' }))
  })

  it('emits the strongest landing within a catch-up frame once', () => {
    const { store } = createScoreStore()
    const feedback = createFeedback()
    let index = 0
    const steps = [false, true, false, true, true, true]
    const strengths = [0, 0.4, 0, 0.8, 0, 0]
    const step: RaceStep = (state) => ({
      state: { ...state, vehicles: state.vehicles.map((vehicle) => vehicle.player
        ? { ...vehicle, grounded: steps[index] ?? true, landingIntensity: strengths[index] ?? 0 } : vehicle) },
      events: [],
    })
    const countingStep: RaceStep = (...args) => { const result = step(...args); index++; return result }
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback, step: countingStep })
    session.start(track, setup)
    session.advance(3.7, noInput)
    session.advance(0.1, noInput)
    expect(vi.mocked(feedback.handle).mock.calls.filter(([event]) => event.type === 'landing'))
      .toEqual([[{ type: 'landing', strength: 0.8 }]])
  })

  it('keeps peak shake from earlier substeps with the final camera pose', () => {
    const { store } = createScoreStore()
    let n = 0
    const step: RaceStep = (state) => ({ state: { ...state, cameraHints: { ...state.cameraHints, shake: n++ === 0 ? 0.8 : 0, speed: n } }, events: [] })
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback: createFeedback(), step })
    session.start(track, setup)
    session.advance(3.7, noInput)
    session.advance(0.05, noInput)
    expect(session.snapshot().state?.cameraHints).toMatchObject({ shake: 0.8, speed: 3 })
  })

  it('posts the player result once and advances active rivals for up to forty seconds', () => {
    const { store } = createScoreStore()
    const step = vi.fn<RaceStep>((state) => ({
      state: { ...state, phase: 'finished', elapsed: 1, vehicles: state.vehicles.map((vehicle) => {
        if (vehicle.player) return { ...vehicle, finishedAt: 1 }
        return vehicle.id === 'ai-1' ? {
          ...vehicle, ...finishApproach(state), lap: state.totalLaps - 1,
        } : vehicle
      }) },
      events: [{ type: 'race-finished', reason: 'finished' }],
    }))
    const feedback = createFeedback()
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback, step })
    session.start(track, setup)
    session.advance(3.7, noInput)
    session.advance(0.25, noInput)
    const initial = session.snapshot()
    const player = initial.state?.vehicles.find((vehicle) => vehicle.player)
    expect(initial.result).toMatchObject({ playerTime: 1, playerPlace: 1, rivalsFinishing: true })
    expect(initial.result?.standings.find(({ id }) => id === 'ai-1')?.finishTime).toBeNull()

    session.advance(0.25, noInput)
    const live = session.snapshot()
    expect(live.result?.standings.find(({ id }) => id === 'ai-1')?.finishTime).toBeGreaterThan(1)
    expect(live.state?.vehicles.find((vehicle) => vehicle.player)).toBe(player)
    expect(live.telemetry.elapsed).toBe(1)

    for (let i = 0; i < 18; i++) session.advance(0.25, noInput)
    expect(session.snapshot().result?.rivalsFinishing).toBe(true)
    // The old five-second cap made genuinely racing rivals appear as DNF.
    // Stop earlier if everyone genuinely finishes; otherwise cap at 40 s.
    for (let i = 0; i < 140; i++) session.advance(0.25, noInput)
    const settled = session.snapshot()
    expect(settled.result).toMatchObject({ playerTime: 1, playerPlace: 1, rivalsFinishing: false })
    expect(settled.state?.elapsed).toBeGreaterThan(6)
    expect(settled.state?.elapsed).toBeLessThanOrEqual(41)
    expect(settled.result?.standings.some(({ finishTime }) => finishTime !== null)).toBe(true)
    session.advance(0.25, noInput)
    expect(session.snapshot()).toBe(settled)
    expect(step).toHaveBeenCalledOnce()
    expect(store.record).toHaveBeenCalledOnce()
    expect(vi.mocked(feedback.handle).mock.calls.filter(([event]) => event.type === 'finish')).toHaveLength(1)
  })

  it('preserves the rival finish window after a stalled frame', () => {
    const { store } = createScoreStore()
    const step: RaceStep = (state) => ({
      state: { ...state, phase: 'finished', elapsed: 1, vehicles: state.vehicles.map((vehicle) => {
        if (vehicle.player) return { ...vehicle, finishedAt: 1 }
        return vehicle.id === 'ai-1' ? {
          ...vehicle, ...finishApproach(state), lap: state.totalLaps - 1,
        } : vehicle
      }) },
      events: [{ type: 'race-finished', reason: 'finished' }],
    })
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback: createFeedback(), step })
    session.start(track, setup)
    session.advance(3.7, noInput)
    session.advance(0.25, noInput)
    const elapsedAtPlayerFinish = session.snapshot().state?.elapsed ?? 0

    // A 60-second frame can simulate only 250 ms because catch-up is capped.
    session.advance(60, noInput)

    const afterStall = session.snapshot()
    expect(afterStall.result?.rivalsFinishing).toBe(true)
    expect((afterStall.state?.elapsed ?? 0) - elapsedAtPlayerFinish).toBeGreaterThanOrEqual(0.24)
    expect((afterStall.state?.elapsed ?? 0) - elapsedAtPlayerFinish).toBeLessThanOrEqual(0.26)
  })

  it('resets a reverse-race player facing reverse travel', () => {
    const { store } = createScoreStore()
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback: createFeedback() })
    session.start({ ...track, start: { ratio: 0.35, reversed: true } }, setup)
    session.advance(4, noInput)
    const tickBeforeReset = session.snapshot().state?.tick
    session.resetPlayer()
    const state = session.snapshot().state
    if (!state) throw new Error('Missing race state')
    expect(tickBeforeReset).toBe(15)
    expect(state.tick).toBe(tickBeforeReset)
    const car = state.vehicles[0]
    if (!car) throw new Error('Missing player')
    const point = state.path.points[car.pathIndex]
    const ahead = state.path.points[(car.pathIndex - 4 + state.path.points.length) % state.path.points.length]
    if (!point || !ahead) throw new Error('Missing path points')
    const expected = Math.atan2(ahead.y - point.y, ahead.x - point.x)
    expect(Math.abs(Math.atan2(Math.sin(car.angle - expected), Math.cos(car.angle - expected)))).toBeLessThan(0.01)
  })

  it('only recovers during unpaused racing and preserves progress and time', () => {
    const { store } = createScoreStore()
    let finish = false
    const step: RaceStep = (state) => ({
      state: {
        ...state,
        phase: finish ? 'finished' : 'running',
        elapsed: 42,
        vehicles: state.vehicles.map((vehicle) => vehicle.player
          ? { ...vehicle, x: vehicle.x + 1000, y: vehicle.y + 1000, speed: 30, lap: 1, nextSector: 3 }
          : vehicle),
      },
      events: finish ? [{ type: 'race-finished', reason: 'water' }] : [],
    })
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback: createFeedback(), step })
    session.start(track, setup)

    const countdown = session.snapshot()
    session.resetPlayer()
    expect(session.snapshot()).toBe(countdown)

    session.advance(3.7, noInput)
    session.advance(1 / 60, noInput)
    session.setPaused(true)
    const paused = session.snapshot()
    session.resetPlayer()
    expect(session.snapshot()).toBe(paused)

    session.setPaused(false)
    const before = session.snapshot()
    const beforePlayer = before.state?.vehicles.find((vehicle) => vehicle.player)
    if (!beforePlayer) throw new Error('Missing player')
    session.resetPlayer()
    const recovered = session.snapshot()
    const player = recovered.state?.vehicles.find((vehicle) => vehicle.player)
    expect(player?.x).not.toBe(beforePlayer.x)
    expect(player?.y).not.toBe(beforePlayer.y)
    expect(player).toMatchObject({ speed: 0, vx: 0, vy: 0, lap: 1, nextSector: 3 })
    expect(recovered.telemetry).toMatchObject({ elapsed: 42, lap: 1 })
    expect(recovered.state?.elapsed).toBe(42)
    expect(recovered.state?.vehicles.filter((vehicle) => !vehicle.player)).toEqual(
      before.state?.vehicles.filter((vehicle) => !vehicle.player),
    )

    finish = true
    session.advance(1 / 60, noInput)
    const finished = session.snapshot()
    expect(finished.state?.phase).toBe('finished')
    session.resetPlayer()
    expect(session.snapshot()).toBe(finished)
  })

  it('warns once for a missed stage gate and offers recovery without rolling back the clock', () => {
    const { store } = createScoreStore()
    const feedback = createFeedback()
    const stage = {
      ...track,
      routeKind: 'point-to-point' as const,
      points: [0, 600, 1200].map((x) => ({ x, y: 0, surface: 'street' as const })),
      // The simulated bypass starts just before the authored gate at x=300.
      recoveryCheckpoints: [0.25],
    }
    const step: RaceStep = (state, input, dt, random) => {
      if (state.tick !== 0) return stepRace(state, input, dt, random)
      const pathIndex = state.path.points.findIndex(({ x }) => x >= 290)
      const vehicles = state.vehicles.map((vehicle) => vehicle.player
        ? { ...vehicle, x: 290, y: 60, vx: 200, speed: 200, pathIndex }
        : vehicle)
      return stepRace({ ...state, vehicles }, input, dt, random)
    }
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback, step })
    session.start(stage, { ...setup, mode: 'time-trial' })
    session.advance(3.7, noInput)
    session.advance(0.2, noInput)
    const missed = session.snapshot()
    expect(missed.state?.missedCheckpoint?.gate).toBe(1)
    expect(missed.state?.vehicles[0]?.nextSector).toBe(1)

    session.advance(0.2, noInput)
    const warnings = vi.mocked(feedback.handle).mock.calls
      .filter(([event]) => event.type === 'ui' && event.emphasis === 'danger')
    expect(warnings).toHaveLength(1)
    const elapsed = session.snapshot().telemetry.elapsed
    session.resetPlayer()
    const recovered = session.snapshot()
    expect(recovered.state?.missedCheckpoint).toBeUndefined()
    expect(recovered.state?.vehicles[0]?.nextSector).toBe(1)
    expect(recovered.state?.vehicles[0]?.x).toBeLessThan(300)
    expect(recovered.telemetry.elapsed).toBeCloseTo(elapsed)
    expect(recovered.state?.elapsed).toBeCloseTo(elapsed)
  })

  it('owns countdown, pause, restart, and observable snapshots', () => {
    const { store } = createScoreStore()
    const step = vi.fn<RaceStep>((state) => ({ state, events: [] }))
    const feedback = createFeedback()
    const session = new RaceSession({
      scoreStore: store,
      random: { next: () => 0.5 },
      feedback,
      now: () => 100,
      step,
    })
    const listener = vi.fn()
    session.subscribe(listener)
    session.start(track, setup)
    const initial = session.snapshot()

    session.advance(3.6, noInput)
    expect(session.snapshot().telemetry).toMatchObject({
      phase: 'countdown',
      countdown: expect.closeTo(0.1),
      elapsed: 0,
    })
    expect(step).not.toHaveBeenCalled()

    session.advance(0.1, noInput)
    expect(session.snapshot().telemetry.phase).toBe('running')
    session.setPaused(true)
    expect(feedback.silenceContinuous).toHaveBeenCalledTimes(2)
    session.advance(1, noInput)
    expect(step).not.toHaveBeenCalled()

    session.setPaused(false)
    session.advance(0.02, noInput)
    expect(step).toHaveBeenCalledOnce()
    session.restart()
    expect(feedback.silenceContinuous).toHaveBeenCalledTimes(3)
    expect(session.snapshot()).toMatchObject({
      telemetry: { phase: 'countdown', countdown: 3.7, elapsed: 0 },
      result: null,
    })
    expect(session.snapshot().state).toEqual(initial.state)
    expect(listener).toHaveBeenCalled()
  })

  it('reports the previous best from the exact category before recording', () => {
    const { store, scores } = createScoreStore()
    scores.push({ time: 20, car: setup.car, difficulty: setup.difficulty, recordedAt: 1, category: raceCategory(track, setup) })
    scores.push({ time: 2, car: setup.car, difficulty: setup.difficulty, recordedAt: 1, category: { ...raceCategory(track, setup), laps: 99 } })
    const step: RaceStep = (state) => ({ state: { ...state, phase: 'finished', vehicles: state.vehicles.map((v) => v.player ? { ...v, finishedAt: 12.5 } : v) }, events: [{ type: 'race-finished', reason: 'finished' }] })
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback: createFeedback(), step })
    runToFirstTick(session)
    expect(session.snapshot().result?.previousBestTime).toBe(20)
  })

  it('reports a failed score write without announcing a record', () => {
    const store: ScoreStore = { forTrack: () => [], record: () => false, removeTrack: () => true }
    const feedback = createFeedback()
    const step = finishFirstVehicle
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback, step })
    runToFirstTick(session)
    expect(session.snapshot().result).toMatchObject({ newRecord: false, scoreSaveFailed: true, highScores: [] })
    expect(feedback.handle).toHaveBeenCalledWith(expect.objectContaining({ type: 'finish', newRecord: false }))
  })

  it('publishes and records a finish exactly once without comparing unclassified legacy times', () => {
    const { store, scores } = createScoreStore()
    scores.push({ time: 1, car: 'blue', difficulty: 'normal', recordedAt: 1 })
    const step: RaceStep = (state) => ({
      state: {
        ...state,
        phase: 'finished',
        elapsed: 12.5,
        vehicles: state.vehicles.map((vehicle, index) => ({
          ...vehicle,
          lap: index === 0 ? state.totalLaps : vehicle.lap,
          finishedAt: index === 0 ? 12.5 : vehicle.finishedAt,
        })),
      },
      events: [{ type: 'race-finished', reason: 'finished' }],
    })
    const feedback = createFeedback()
    const session = new RaceSession({
      scoreStore: store,
      random: { next: () => 0.5 },
      feedback,
      now: () => 250,
      step,
    })
    runToFirstTick(session)
    session.advance(0.02, noInput)

    expect(store.record).toHaveBeenCalledOnce()
    expect(store.record).toHaveBeenCalledWith(track.id, {
      time: 12.5,
      car: 'blue',
      difficulty: 'normal',
      recordedAt: 250,
      category: expect.objectContaining({ laps: 3, mode: 'normal' }),
    })
    expect(session.snapshot().result).toMatchObject({
      outcome: 'finished',
      trackId: track.id,
      playerPlace: 1,
      playerTime: 12.5,
      newRecord: true,
      highScores: [{ time: 12.5 }],
    })
    expect(session.snapshot().result?.highScores.map(score => score.time)).toEqual([12.5])
    expect(session.snapshot().result?.previousBestTime).toBeUndefined()
    expect(feedback.handle).toHaveBeenCalledWith({
      type: 'finish',
      place: 1,
      newRecord: true,
    })
    expect(feedback.silenceContinuous).toHaveBeenCalledTimes(2)
  })

  it('keeps an opponent finish in standings and results as the player continues and finishes', () => {
    const { store } = createScoreStore()
    let frames = 0
    const step: RaceStep = (state, input, deltaSeconds, random) => {
      const point = state.path.points[0]
      const player = state.vehicles[0]
      const rival = state.vehicles[1]
      if (!point || !player || !rival) throw new Error('Missing race fixtures')
      const atLine = { x: point.x, y: point.y, z: 0, vx: 0, vy: 0, speed: 0 }
      const approachingFinish = finishApproach(state)
      const prepared = frames++ === 0
        ? {
            ...state,
            elapsed: 10,
            vehicles: [
              { ...player, ...atLine, pathIndex: 0 },
              { ...rival, ...approachingFinish },
            ],
          }
        : {
            ...state,
            vehicles: [
              { ...player, ...approachingFinish },
              rival,
            ],
          }
      return stepRace(prepared, input, deltaSeconds, random)
    }
    const session = new RaceSession({ scoreStore: store, random: { next: () => 0.5 }, feedback: createFeedback(), step })
    session.start(track, { ...setup, laps: 1 })
    session.advance(3.7, noInput)
    session.advance(1 / 60, noInput)

    const running = session.snapshot()
    expect(running.state?.phase).toBe('running')


    expect(running.standings[0]).toMatchObject({ id: 'ai-1', place: 1 })
    expect(running.standings[0]?.finishTime).toBeGreaterThan(10)
    expect(running.standings[0]?.finishTime).toBeLessThan(10 + 1 / 60)
    expect(running.result).toBeNull()

    session.advance(1 / 60, noInput)
    const finished = session.snapshot()
    expect(finished.result).toMatchObject({ outcome: 'finished', playerPlace: 2 })
    expect(finished.result?.playerTime).toBeGreaterThan(10 + 1 / 60)
    expect(finished.result?.playerTime).toBeLessThan(10 + 2 / 60)
    expect(finished.result?.standings).toMatchObject([
      { id: 'ai-1', place: 1, finishTime: running.standings[0]?.finishTime },
      { id: 'player', place: 2, finishTime: finished.result?.playerTime },
    ])
    expect(store.record).toHaveBeenCalledOnce()
  })

  it('publishes water once, silences feedback, and never writes a score', () => {
    const { store } = createScoreStore()
    const step: RaceStep = (state) => ({
      state: {
        ...state,
        phase: 'finished',
        elapsed: 12.5,
        vehicles: state.vehicles.map((vehicle) =>
          vehicle.player ? { ...vehicle, finishedAt: 12.5 } : vehicle,
        ),
      },
      events: [{ type: 'race-finished', reason: 'water' }],
    })
    const feedback = createFeedback()
    const session = new RaceSession({
      scoreStore: store,
      random: { next: () => 0.5 },
      feedback,
      now: () => 250,
      step,
    })
    runToFirstTick(session)
    session.advance(0.02, noInput)

    expect(session.snapshot().result).toMatchObject({
      outcome: 'water',
      playerTime: null,
      newRecord: false,
      highScores: [],
    })
    expect(
      session.snapshot().result?.standings.find(({ player }) => player),
    ).toMatchObject({
      id: 'player',
      finishTime: null,
    })
    expect(
      session.snapshot().state?.vehicles.find(({ player }) => player)
        ?.finishedAt,
    ).toBeNull()
    expect(
      session.snapshot().standings.find(({ player }) => player)?.finishTime,
    ).toBeNull()
    expect(store.record).not.toHaveBeenCalled()
    expect(feedback.silenceContinuous).toHaveBeenCalledTimes(2)
    expect(
      vi.mocked(feedback.handle).mock.calls.filter(
        ([event]) => event.type === 'finish',
      ),
    ).toEqual([
      [{ type: 'finish', place: 1, newRecord: false }],
    ])
  })

  it.each([
    ['time-bomb', 0, 'timeout'],
    ['coin-rush', 0, 'timeout'],
    ['coin-rush', 1, 'complete'],
  ] as const)('routes %s finish feedback for throttle %i and outcome %s', (kind, throttle, outcome) => {
    const geometry = new TrackGeometryService()
    const level = starterLevel(kind, 'grass')
    const prepared = prepareArcadeAttempt({ ...level, rules: { ...level.rules, seconds: 5 } }, geometry, { car: 'blue' })
    if ('error' in prepared) throw new Error(prepared.error)
    const feedback = createFeedback()
    const session = new RaceSession({ geometry, scoreStore: createScoreStore().store, feedback, random: { next: () => 0.5 } })
    session.start(prepared.track, { ...prepared.setup, arcade: true })
    for (let frame = 0; frame < 100 && !session.snapshot().result; frame++) session.advance(0.125, { ...noInput, throttle })
    expect(session.snapshot().result).toBeTruthy()
    expect(prepared.setup.playground.read().outcome).toBe(outcome)
    const finish = expect.objectContaining({ type: 'finish' })
    if (outcome === 'complete') expect(feedback.handle).toHaveBeenCalledWith(finish)
    else expect(feedback.handle).not.toHaveBeenCalledWith(finish)
    session.stop()
  })

  it('includes the player car and cornering load in engine feedback', () => {
    const { store } = createScoreStore()
    const feedback = createFeedback()
    const session = new RaceSession({
      scoreStore: store,
      random: { next: () => 0.5 },
      feedback,
      step: (state) => ({ state, events: [] }),
    })
    session.start(track, { ...setup, car: 'red' })
    session.advance(3.7, noInput)
    session.advance(0.02, {
      ...noInput,
      steering: -0.75,
    })

    expect(feedback.handle).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'engine',
        car: 'red',
        cornering: 0.75,
      }),
    )
  })
})

it('captures private Cup evidence in memory without writing scores or personal ghosts', () => {
  const scoreStore = { forTrack: vi.fn(() => []), record: vi.fn(() => true), removeTrack: vi.fn(() => true) }
  const ghostStore = { load: vi.fn(() => null), record: vi.fn(() => true) }
  const session = new RaceSession({ scoreStore, ghostStore, random: { next: () => 0.5 }, feedback: createFeedback(), step: finishFirstVehicle })
  const practice = { ...setup, laps: 1, mode: 'time-trial' as const, cupPractice: true as const }
  session.start(track, practice)
  session.advance(3.7, noInput)
  session.advance(.02, noInput)
  expect(session.snapshot().result).toMatchObject({ practiceOnly: true, playerTime: 12.5, newRecord: false, highScores: [] })
  expect(session.creatorGhostChallenge(track, practice, true)).toMatchObject({ car: practice.car, laps: 1, time: 12.5 })
  expect(session.creatorGhostChallenge(track, practice)).toBeNull()
  expect(scoreStore.record).not.toHaveBeenCalled()
  expect(scoreStore.forTrack).not.toHaveBeenCalled()
  expect(ghostStore.record).not.toHaveBeenCalled()
  expect(ghostStore.load).not.toHaveBeenCalled()
  session.destroy()
})
