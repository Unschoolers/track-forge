import { ReplayControls, MAX_REPLAY_BYTES, REPLAY_VERSION, replayRandom, validSetup, type ReplayControl, type ReplaySetup } from '@/domain/race/replayContract'
import type { DriverInput, RaceState } from '@/domain/race/raceState'
import { DriftTrial } from '@/domain/race/driftTrial'
import { applyDriftAutoThrottle } from '@/domain/race/driftAutoThrottle'
import { RACE_TICK_SECONDS, stepRaceTick, type RaceStepResult } from '@/domain/race/raceEngine'
import { normalizeRouteKind, type Track } from '@/domain/model'
import type { GhostRun } from './ghostReplay'
import type { RaceSetup } from './raceSessionTypes'

export type ProofCapturePurpose = 'private' | { readonly driftAutoAccelerate: boolean }

export function proofRaceSetup(track: Track, setup: ReplaySetup, ghost: { readonly run: GhostRun; readonly name: string } | undefined,
  purpose: ProofCapturePurpose | undefined): RaceSetup {
  if (!validSetup(setup) || (!setup.cup && setup.laps !== 1) ||
      (normalizeRouteKind(track.routeKind) === 'point-to-point' && setup.laps !== 1)) throw new Error('Invalid proof capture setup.')
  const base: RaceSetup = { car: setup.car, laps: setup.laps, difficulty: 'normal', mode: 'time-trial',
    ...(setup.playerTuning ? { playerTuning: setup.playerTuning } : {}) }
  if (!setup.cup) return base
  const { driftSeconds, lighting, weather } = setup.cup
  const mixedCup = driftSeconds !== undefined || typeof purpose === 'object'
  return { ...base, cupPractice: true, lighting, weather,
    ...(mixedCup ? { mixedCup: true } : {}),
    ...(driftSeconds === undefined ? {} : { driftTrial: new DriftTrial(driftSeconds) }),
    ...(ghost ? { weeklyGhost: ghost.run, weeklyGhostName: ghost.name } : {}) }
}

export type ProofCaptureResult =
  | { readonly status: 'recording' }
  | { readonly status: 'unavailable'; readonly reason: string }
  | { readonly status: 'complete'; readonly controls: readonly ReplayControl[] }

export class ProofCapture {
  readonly random: ReturnType<typeof replayRandom>
  private readonly tape = new ReplayControls()
  private recoveryPending = false
  private ticks = 0
  private result: ProofCaptureResult = { status: 'recording' }

  constructor(setup: ReplaySetup, private readonly driftAutoAccelerate = false) { this.random = replayRandom(setup.seed) }

  advance(state: RaceState, input: DriverInput, drift: DriftTrial | undefined): RaceStepResult {
    const controls = drift && this.driftAutoAccelerate ? applyDriftAutoThrottle(drift.read(), input) : input
    const { steering, throttle, braking } = controls
    const next = drift ? drift.step(state, controls, RACE_TICK_SECONDS, this.random)
      : stepRaceTick(state, { tick: state.tick + 1, controls: { player: { steering, throttle, braking } } }, this.random)
    this.record(controls, next.state.tick)
    return next
  }

  acceptedRecovery(): void {
    if (this.result.status !== 'recording') return
    if (this.recoveryPending) this.invalidate('Multiple accepted recoveries in one tick cannot be encoded.')
    else this.recoveryPending = true
  }

  record(input: DriverInput, tick: number): void {
    if (this.result.status !== 'recording') return
    if (tick !== this.ticks + 1) {
      this.invalidate('Race tick sequence changed.')
      return
    }
    try {
      this.tape.append(input.steering, input.throttle, input.braking, this.recoveryPending)
      this.ticks++
      this.recoveryPending = false
    } catch (error) {
      this.invalidate(error instanceof Error ? error.message : 'Invalid race proof input.')
    }
  }

  finish(legal: boolean): void {
    if (this.result.status !== 'recording') return
    if (!legal || !this.ticks || this.recoveryPending) {
      this.invalidate('Race did not produce a complete legal input tape.')
      return
    }
    const controls = this.tape.snapshot()
    // The tape contains ASCII JSON numbers and punctuation. Include the UUID
    // envelope overhead, not just the controls, in the transport size limit.
    const bytes = JSON.stringify({ version: REPLAY_VERSION, sessionId: '0'.repeat(36), controls }).length
    if (bytes > MAX_REPLAY_BYTES) this.invalidate('Race proof exceeds size limit.')
    else this.result = { status: 'complete', controls }
  }

  snapshot(): ProofCaptureResult {
    return this.result.status === 'complete'
      ? { status: 'complete', controls: this.result.controls.map(row => [...row]) }
      : this.result
  }

  private invalidate(reason: string): void { this.result = { status: 'unavailable', reason } }
}
