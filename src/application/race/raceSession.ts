import { canRequestManualRecovery, MANUAL_RECOVERY_COOLDOWN_SECONDS } from './manualRecoveryAvailability'
import { enforceFriendChallengeSetup } from './friendChallengeSetup'
import { DEFAULT_WEATHER } from '@/domain/race/weather'
import type { GhostAppearance } from '@/domain/race/ghostAppearance'
import type { GhostRaceConditions } from '@/domain/race/ghostRaceConditions'
import { RACE_LAP_COUNTS } from '@/domain/race/raceLaps'
import type { NearbyVehiclePose } from '@/application/multiplayer/nearbyPoseSync'
import type { RaceVehicleFinish } from '@/application/multiplayer/nearbyRaceLineup'
import { createPlayerTuning, resolvePlayerTuning } from '@/domain/race/playerTuning'
import { alignNearbyDriftFrame, NEARBY_CLOCK_RESET_SECONDS, type NearbySessionRace, nearbyTimelineElapsed, updateNearbyRound } from './nearbyRaceSession'
import { CAR_IDS, normalizeRouteKind, type RouteKind, type CarId, type CreatorGhostChallenge, type Track } from '@/domain/model'
import { EventBus, type Unsubscribe } from '@/application/eventBus'
import type { RandomSource } from '@/application/ports/random'
import type { ScoreStore } from '@/application/ports/storage'
import {
  RACE_TICK_SECONDS, isRivalRacing, recoverRacePlayer, stepFinishingRivals, stepRace, type RaceStep,
} from '@/domain/race/raceEngine'
import { hardRivalProfiles } from '@/domain/race/ai/aiCarDrivingProfiles'
import { createRace } from '@/domain/race/raceFactory'
import { rankVehicles, raceProgress } from '@/domain/race/ranking'
import { countdownCue, RACE_COUNTDOWN_SECONDS, type DriverInput, type RaceState } from '@/domain/race/raceState'
import type { FeedbackPort } from '@/application/ports/feedback'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { ghostPoseAt, type GhostAvailability, type GhostPose, type GhostRun, type GhostSetup, type GhostStore } from './ghostReplay'
import { ghostReference, raceCoaching, type RaceCoaching } from './raceCoaching'
import { LapTiming } from '@/application/race/lapTiming'
import { GhostRecording } from '@/application/race/ghostRecording'
import { captureSoloDriftFinish, recoverSoloDriftGhost, sampleSoloDriftGhost } from './driftGhost'
import { decodeCreatorGhostChallenge } from '@/domain/track/creatorGhostChallenge'
import { interpolateRaceState } from '@/application/race/racePresentation'
import { RaceDiagnosticsRecording, type RaceDiagnosticsReport } from '@/application/race/raceDiagnostics'
import { countsDrivingTime, createRaceResult, toRaceStanding, withoutPlayerFinish } from '@/application/race/raceResultRecorder'
import { type DriftFeedbackCues, driftFeedbackForTick, routeRaceFeedback, routeFinishFeedback } from '@/application/race/raceFeedback'
import { DRIFT_BOOST_V1_RULES } from '@/domain/race/driftBoost'
import { BOOST_PRACTICE_AVAILABLE } from '@/application/race/boostPracticeConfig'
import type { ReplaySetup } from '@/domain/race/replayContract'
import { ProofCapture, proofRaceSetup, type ProofCapturePurpose, type ProofCaptureResult } from '@/application/race/proofCapture'
import { finishSector, placeSectorPlayer } from './sectorPractice'
import { placeEditorTestDrivePlayer, previewStep } from './editorTestDrive'
import { oneRunForOpenRoute, resolvedRaceSetup, externalTarget, showingGhost, usesEditorApproach, cupTrainingSetup, isTrainingOrTestDrive, isRaceTestDrive, isTransientPreview, type GhostOrigin, type RaceMode, type RaceSetup, type RaceSplit, type RaceTelemetry, type RaceResult, type RaceSessionSnapshot } from './raceSessionTypes'

export type { RaceMode, RaceSetup, RaceSplit, RaceTelemetry, RaceStanding, RaceResult, RaceSessionSnapshot } from './raceSessionTypes'

export interface RaceSessionPort {
  coaching?(): RaceCoaching | undefined
  ghostSetups?(track: Track): readonly GhostSetup[]
  ghostAvailability?(track: Track, setup: RaceSetup): GhostAvailability
  ghostTime?(track: Track, setup: RaceSetup): number | null
  creatorGhostChallenge?(track: Track, setup: RaceSetup, completedRun?: boolean): CreatorGhostChallenge | null
  diagnosticsReport?(): RaceDiagnosticsReport | null
  /** Internal capture-only entry; not an authorization or a persisted race setup. */
  startProofCapture?(track: Track, setup: ReplaySetup, ghost?: { readonly run: GhostRun; readonly name: string }, purpose?: ProofCapturePurpose): void
  proofCaptureResult?(): ProofCaptureResult | null
  start(track: Track, setup: RaceSetup, startsAt?: number): void
  scheduleNearbyStart?(startsAt: number): void
  setStartGate?(pending: (runId: number) => boolean): void
  restart(): void
  abandon(): void
  stop(): void
  resetPlayer(): void
  setPaused(paused: boolean): void
  advance(deltaSeconds: number, input: DriverInput): void
  snapshot(): RaceSessionSnapshot
  /** Optional render-only interpolation for display refresh rates above or below 60 Hz. */
  presentationState?(): RaceState | null
  presentationGhost?(elapsed: number): GhostPose | null | undefined
  nearbyGhosts?(): readonly NearbyVehiclePose[]
  nearbyPaints?(): readonly RaceVehicleFinish[]
  subscribe(listener: (snapshot: RaceSessionSnapshot) => void): Unsubscribe
  destroy(): void
}

export interface RaceSessionDependencies {
  /** Actual player simulation ticks, excluding private and diagnostic runs. */
  readonly drivingTicks?: (ticks: number) => void
  readonly flushDrivingTime?: () => void
  readonly nearby?: NearbySessionRace | undefined
  readonly scoreStore: ScoreStore
  readonly random: RandomSource
  readonly feedback: FeedbackPort
  readonly now?: () => number
  /** Shared monotonic clock for Nearby countdown times (independent of wall clock). */
  readonly monotonicNow?: () => number
  readonly step?: RaceStep
  readonly geometry?: TrackGeometryService
  readonly rehearsalKey?: () => string | undefined
  readonly ghostStore?: GhostStore
  readonly captureAppearance?: (car: CarId) => GhostAppearance
}
interface RaceTickProgress extends Omit<RaceTickResult, 'events'> {
  events: ReturnType<RaceStep>['events'][number][]
  stepped: boolean
  peakShake: number
  drift?: DriftFeedbackCues | undefined
}
interface RaceTickResult {
  state: RaceState
  events: ReturnType<RaceStep>['events']
  boostIgnited: boolean
  peakLanding: number
  nearbyFinishTime: number | undefined
}
interface CountdownAdvance {
  state: RaceState
  nearbyElapsed: number | undefined
  runningTime: number
  changed: boolean
}

interface RunStartOptions {
  readonly proofCapture?: ProofCapture
  readonly privateProof?: boolean
  readonly previousTraining?: {
    readonly timing: LapTiming
    readonly bestRace: number | null
  }
}

const EMPTY_TELEMETRY: RaceTelemetry = {
  phase: 'countdown', countdown: RACE_COUNTDOWN_SECONDS, elapsed: 0,
  position: 1, vehicleCount: 0, lap: 0, totalLaps: 0,
}

// Limit running catch-up to 250 ms per frame after background stalls.
const MAX_CATCH_UP = 0.25
const TICK_EPSILON = 1e-10
const EDITOR_TEST_DRIVE_COUNTDOWN_SECONDS = 1
const HARD_RIVAL_PROFILES = hardRivalProfiles()
// After the player finishes, continue real rival physics long enough for a
// competitive field to finish; otherwise even valid times 10-35 seconds back
// become misleading UNFINISHED rows. Stops early once all rivals finish.
export const RIVAL_FINISH_SECONDS = 40
const EMPTY_RACE: RaceSessionSnapshot = {
  track: null, setup: null, state: null, telemetry: EMPTY_TELEMETRY, standings: [], result: null,
}

function validatedTuning(setup: RaceSetup): RaceSetup {
  if (!setup.playerTuning) return setup
  if (setup.mode === 'boost-practice' || (setup.mode === 'nearby' && setup.driftTrial)) {
    throw new Error('Race tuning is not available in this race mode')
  }
  return { ...setup, playerTuning: createPlayerTuning(setup.playerTuning) }
}

function landingImpact(before: RaceState['vehicles'][number] | undefined, after: RaceState['vehicles'][number] | undefined): number {
  return before && after && !before.grounded && after.grounded ? after.landingIntensity : 0
}

export class RaceSession implements RaceSessionPort {
  private readonly events = new EventBus<RaceSessionSnapshot>()
  private readonly now: () => number
  private readonly monotonicNow: () => number
  private step: RaceStep = stepRace
  private current = EMPTY_RACE
  private runId = 0
  private startGate?: (runId: number) => boolean
  private playerRecoveryRevision = 0
  private recoveryCooldownUntilTick = 0
  private lastPositionCueAt = Number.NEGATIVE_INFINITY
  private remainder = 0
  private previousPresentationTick: RaceState | null = null
  private readonly presentationDiscontinuities = new Set<string>()
  private readonly ghostCursor = { index: 1 }
  private startsAt: number | undefined
  private localCountdownCuePending = false
  private nearbyTimingOffset = 0
  private rehearsalRun = false
  private rivalFinishRemaining = 0
  private destroyed = false
  private readonly geometry: TrackGeometryService
  private bestGhost: GhostRun | null = null
  private ghostOrigin: GhostOrigin | undefined
  private personalGhostTime: number | undefined
  private completedGhost: { readonly trackId: Track['id']; readonly car: CarId; readonly laps: number; readonly run: GhostRun } | null = null
  private recording: GhostRecording | null = null
  private diagnostics: RaceDiagnosticsRecording | null = null
  private proofCapture: ProofCapture | null = null
  private privateProof = false
  private timing = new LapTiming()
  private trainingBestRace: number | null = null

  constructor(private readonly dependencies: RaceSessionDependencies) {
    this.now = dependencies.now ?? (() => Date.now())
    this.monotonicNow = dependencies.monotonicNow ?? (() => performance.now())
    this.geometry = dependencies.geometry ?? new TrackGeometryService()
  }

  start(track: Track, setup: RaceSetup, startsAt?: number): void {
    this.startRun(track, cupTrainingSetup(setup), startsAt)
  }

  startProofCapture(track: Track, setup: ReplaySetup, ghost?: { readonly run: GhostRun; readonly name: string }, purpose?: ProofCapturePurpose): void {
    const race = proofRaceSetup(track, setup, ghost, purpose)
    const proofCapture = new ProofCapture(setup, typeof purpose === 'object' && purpose.driftAutoAccelerate)
    this.startRun(track, race, undefined, { proofCapture, privateProof: purpose === 'private' })
  }

  proofCaptureResult(): ProofCaptureResult | null { return this.proofCapture?.snapshot() ?? null }

  private startRun(track: Track, setup: RaceSetup, startsAt?: number, options: RunStartOptions = {}): void {
    if (this.destroyed) return
    const prepared = this.prepareSetup(enforceFriendChallengeSetup(track, setup))
    if (!prepared) return
    if (!isTransientPreview(prepared)) this.flushDrivingTime()
    setup = prepared
    this.resetRunState(setup, options)
    const routeKind = normalizeRouteKind(track.routeKind)
    setup = oneRunForOpenRoute(track, setup)
    const nearby = this.configureStartClock(setup, startsAt)
    const boostPractice = setup.mode === 'boost-practice'
    this.initializeOpponent(track, setup, nearby, boostPractice)
    const resolved = resolvedRaceSetup(track, setup, routeKind, this.bestGhost)
    this.trainingBestRace = options.previousTraining?.bestRace ?? null
    const state = this.createInitialState(track, setup, routeKind, {
      resolvedMode: resolved.mode, nearby, boostPractice, previousTiming: options.previousTraining?.timing,
    })
    const trial = setup.party ?? setup.driftTrial
    this.step = trial ? trial.step : previewStep(setup, this.dependencies.step ?? stepRace)
    this.initializeRunRecordings(state, setup, nearby, boostPractice)
    this.runId += 1
    this.publish(this.buildSnapshot(track, resolved, state, null))
    if (this.startsAt !== undefined) {
      this.dependencies.feedback.handle({ type: 'countdown', cue: countdownCue(state.countdown) })
    }
  }

  private configureStartClock(setup: RaceSetup, startsAt: number | undefined): boolean {
    const nearby = setup.mode === 'nearby'
    this.startsAt = nearby ? startsAt : undefined
    this.nearbyTimingOffset = 0
    this.localCountdownCuePending = !nearby
    return nearby
  }

  private initializeOpponent(track: Track, setup: RaceSetup, nearby: boolean, boostPractice: boolean): void {
    const opponent = setup.soloDriftGhost ? { run: setup.soloDriftGhost.previous, origin: undefined }
      : this.resolveBestGhost(track, setup, nearby, boostPractice)
    this.bestGhost = opponent?.run ?? null
    this.ghostOrigin = opponent?.origin
    this.personalGhostTime = opponent?.origin === 'creator'
      ? this.dependencies.ghostStore?.load(track, setup)?.time : undefined
  }

  private resetRunState(setup: RaceSetup, options: RunStartOptions): void {
    this.current.setup?.party?.destroy()
    this.rehearsalRun = Boolean(this.dependencies.rehearsalKey?.())
    const noRecovery = setup.party || setup.arcade || (setup.mixedCup && setup.driftTrial)
    this.recoveryCooldownUntilTick = noRecovery ? Number.MAX_SAFE_INTEGER : 0
    this.playerRecoveryRevision = 0
    this.proofCapture = options.proofCapture ?? null
    this.privateProof = options.privateProof === true
    this.previousPresentationTick = null
    this.completedGhost = null
    this.presentationDiscontinuities.clear()
    this.dependencies.feedback.silenceContinuous()
    this.remainder = 0
    this.rivalFinishRemaining = 0
    this.lastPositionCueAt = Number.NEGATIVE_INFINITY
  }

  private createInitialState(
    track: Track, setup: RaceSetup, routeKind: RouteKind,
    { resolvedMode, nearby, boostPractice, previousTiming }: {
      resolvedMode: RaceMode; nearby: boolean; boostPractice: boolean; previousTiming: LapTiming | undefined
    },
  ): RaceState {
    const base = this.createBaseRace(track, setup, routeKind)
    const nearbyGrid = nearby ? setup.gridPositions : undefined
    const created = setup.sectorPractice ? placeSectorPlayer(base, setup.sectorPractice.gate)
      : setup.party ? setup.party.initialize(base)
      : setup.driftTrial ? setup.driftTrial.initialize(base, nearbyGrid) : placeEditorTestDrivePlayer(base, setup)
    this.timing = this.createRunLapTiming(created, setup, previousTiming)
    if (!nearby && resolvedMode !== 'ghost' && resolvedMode !== 'time-trial' && !boostPractice) {
      return setup.difficulty === 'hard' ? { ...created, aiProfileOverrides: HARD_RIVAL_PROFILES } : created
    }
    const countdown = this.startsAt === undefined ? created.countdown : Math.max(0, (this.startsAt - this.monotonicNow()) / 1000)
    return {
      ...created,
      countdown: usesEditorApproach(setup) ? EDITOR_TEST_DRIVE_COUNTDOWN_SECONDS : countdown,
      vehicles: created.vehicles.filter((vehicle) => vehicle.player),
    }
  }

  private createBaseRace(track: Track, setup: RaceSetup, routeKind: RouteKind): RaceState {
    return createRace({
      path: this.geometry.get(track).path,
      playerCar: setup.car,
      ...(setup.playerTuning ? { playerPhysics: resolvePlayerTuning(setup.car, setup.playerTuning) } : {}),
      difficulty: setup.difficulty,
      laps: setup.laps,
      startRatio: track.start?.ratio,
      reversed: routeKind === 'point-to-point' ? false : track.start?.reversed,
      routeKind,
      gridPositions: setup.gridPositions,
      recoveryCheckpoints: track.recoveryCheckpoints,
      ...(setup.driftBoostRules ? { driftBoostRules: setup.driftBoostRules } : {}),
    })
  }

  coaching(): RaceCoaching | undefined {
    return raceCoaching(this.current, this.bestGhost, this.ghostOrigin, this.timing.target)
  }

  private createRunLapTiming(created: RaceState, setup: RaceSetup, previousTiming: LapTiming | undefined): LapTiming {
    const gatesPerLap = (created.timingGates?.length ?? 0) + 1
    const expectedSplits = setup.laps * gatesPerLap
    const showGhost = setup.mode === 'ghost' || setup.showBestGhost || setup.weeklyGhost != null
    const reference = showGhost ? ghostReference(created, this.bestGhost, expectedSplits) : undefined
    const timing = new LapTiming(
      reference?.length === expectedSplits ? reference : undefined,
      gatesPerLap,
      setup.cupTraining ? { bestLap: previousTiming?.bestLap ?? null } : undefined,
    )
    if (previousTiming) {
      timing.lastLap = previousTiming.lastLap
      timing.trainingLapGap = previousTiming.trainingLapGap
    }
    return timing
  }

  private initializeRunRecordings(state: RaceState, setup: RaceSetup, nearby: boolean, boostPractice: boolean): void {
    const player = state.vehicles.find((vehicle) => vehicle.player)
    if (setup.mixedCup || isTransientPreview(setup)) {
      setup.soloDriftGhost?.start(setup.car, player)
      this.recording = null
      this.diagnostics = null
      return
    }
    this.recording = !nearby && !boostPractice && !isRaceTestDrive(setup) && player && (this.dependencies.ghostStore || setup.cupPractice)
      ? new GhostRecording(player, this.dependencies.captureAppearance?.(setup.car)) : null
    this.diagnostics = nearby ? null : new RaceDiagnosticsRecording(state)
  }

  private prepareSetup(requested: RaceSetup): RaceSetup | null {
    const setup = validatedTuning(requested)
    if (setup.mode === 'boost-practice' && !BOOST_PRACTICE_AVAILABLE) return null
    if (setup.mode === 'boost-practice' && setup.driftBoostRules && !setup.driftBoostRules.enabled) return null
    if (setup.mode === 'boost-practice' && !setup.driftBoostRules) {
      return { ...setup, driftBoostRules: DRIFT_BOOST_V1_RULES }
    }
    if (setup.mode !== 'boost-practice' && setup.driftBoostRules) {
      const withoutBoostRules = { ...setup }
      delete withoutBoostRules.driftBoostRules
      return withoutBoostRules
    }
    return setup
  }

  private resolveBestGhost(track: Track, setup: RaceSetup, nearby: boolean, boostPractice: boolean): { run: GhostRun; origin: GhostOrigin } | null {
    if (nearby || boostPractice || isRaceTestDrive(setup)) return null
    if (setup.weeklyGhost !== undefined) return setup.weeklyGhost ? { run: setup.weeklyGhost, origin: 'weekly' } : null
    if (setup.cupPractice || setup.cupTraining) return null
    if (setup.mode === 'ghost' && externalTarget(track, setup)) {
      const challenge = track.creatorChallenge
      return challenge?.laps === setup.laps
        ? { run: challenge, origin: track.inboxChallengeOrigin ? 'friend' : 'creator' } : null
    }
    const personal = this.dependencies.ghostStore?.load(track, setup)
    return personal ? { run: personal, origin: 'personal' } : null
  }

  /** Armed by the host only after all peers report their race scenes ready. */
  scheduleNearbyStart(startsAt: number): void {
    if (!Number.isFinite(startsAt) || this.current.setup?.mode !== 'nearby' ||
        this.current.state?.phase !== 'countdown' || this.startsAt !== undefined) return
    this.startsAt = startsAt
    const { track, setup, state } = this.current
    const countdown = Math.max(0, (startsAt - this.monotonicNow()) / 1000)
    this.publish(this.buildSnapshot(track, setup, { ...state, countdown }, null))
    this.dependencies.feedback.handle({ type: 'countdown', cue: countdownCue(countdown) })
  }

  /** Available replay combinations for the race preparation selectors. */
  ghostSetups(track: Track): readonly GhostSetup[] {
    if (track.creatorChallenge && track.inboxChallengeOrigin) {
      const { car, laps } = track.creatorChallenge
      return [{ car, laps }]
    }
    const store = this.dependencies.ghostStore
    if (!store) return []
    if (store.availableSetups) return store.availableSetups(track)
    const laps = track.routeKind === 'point-to-point' ? [1] : RACE_LAP_COUNTS
    return CAR_IDS.flatMap(car => laps.flatMap(laps =>
      store.load(track, { car, laps }) ? [{ car, laps }] : []))
  }

  ghostAvailability(track: Track, setup: RaceSetup): GhostAvailability {
    setup = oneRunForOpenRoute(track, setup)
    if (setup.mode === 'boost-practice' || setup.cupPractice || isTrainingOrTestDrive(setup)) return { kind: 'none' }
    if (externalTarget(track, setup)) {
      if (!track.creatorChallenge) return { kind: 'none' }
      return track.creatorChallenge.laps === setup.laps
        ? { kind: 'exact', time: track.creatorChallenge.time }
        : { kind: 'different-setup', setup: { car: track.creatorChallenge.car, laps: track.creatorChallenge.laps } }
    }
    const store = this.dependencies.ghostStore
    if (store?.availability) return store.availability(track, setup)
    const time = store?.load(track, setup)?.time
    return time === undefined ? { kind: 'none' } : { kind: 'exact', time }
  }

  ghostTime(track: Track, setup: RaceSetup): number | null {
    if (setup.mode === 'boost-practice' || setup.cupPractice || isTrainingOrTestDrive(setup)) return null
    setup = oneRunForOpenRoute(track, setup)
    if (externalTarget(track, setup)) {
      return track.creatorChallenge?.laps === setup.laps ? track.creatorChallenge.time : null
    }
    return this.dependencies.ghostStore?.load(track, setup)?.time ?? null
  }

  creatorGhostChallenge(track: Track, setup: RaceSetup, completedRun = false): CreatorGhostChallenge | null {
    if (isTrainingOrTestDrive(setup) || (setup.cupPractice && !completedRun)) return null
    setup = oneRunForOpenRoute(track, setup)
    const completed = this.completedGhost
    const run = completedRun
      ? completed?.trackId === track.id && completed.car === setup.car && completed.laps === setup.laps
        ? completed.run : null
      : this.dependencies.ghostStore?.load(track, setup) ?? null
    if (!run) return null
    return decodeCreatorGhostChallenge({ car: run.car, laps: setup.laps, time: run.time, frames: run.frames,
      ...(run.splits ? { splits: run.splits } : {}), ...(run.conditions ? { conditions: run.conditions } : {}),
      ...(run.appearance ? { appearance: run.appearance } : {}) }) ?? null
  }

  restart(): void {
    const { track, setup } = this.current
    if (!track || !setup || setup.mode === 'nearby' || this.destroyed) return
    if (setup.cupTraining) {
      this.startRun(track, setup, undefined, { previousTraining: { timing: this.timing, bestRace: this.trainingBestRace } })
    } else this.start(track, setup)
  }

  abandon(): void {
    const { track, setup, state, result } = this.current
    if (!track || !setup || !state || result || setup.mode === 'nearby' || this.destroyed) return
    const terminal = withoutPlayerFinish({ ...state, phase: 'finished', paused: true })
    const abandoned = this.createCurrentResult(terminal, 'abandoned')
    if (!abandoned) return
    this.previousPresentationTick = null
    this.presentationDiscontinuities.clear()
    this.remainder = 0
    this.rivalFinishRemaining = 0
    this.publish(this.buildSnapshot(track, setup, terminal, this.finishPlayerRun(abandoned, terminal)))
  }

  stop(): void {
    if (!this.current.state || this.destroyed) return
    this.flushDrivingTime()
    this.previousPresentationTick = null
    this.presentationDiscontinuities.clear()
    this.dependencies.feedback.silenceContinuous()
    this.remainder = 0
    this.rivalFinishRemaining = 0
    this.bestGhost = null
    this.ghostOrigin = undefined
    this.personalGhostTime = undefined
    this.completedGhost = null
    this.recording = null
    this.diagnostics = null
    this.proofCapture = null
    this.timing = new LapTiming()
    this.trainingBestRace = null
    this.localCountdownCuePending = false
    this.step = this.dependencies.step ?? stepRace
    this.current.setup?.party?.destroy()
    this.publish(EMPTY_RACE)
  }

  resetPlayer(): void {
    const state = this.current.state
    if (!state || this.destroyed || !canRequestManualRecovery(this.current)) return
    const recovered = this.current.setup?.driftTrial?.recover(state) ?? recoverRacePlayer(state)
    if (recovered === state) return
    this.recoveryCooldownUntilTick = state.tick + Math.ceil(MANUAL_RECOVERY_COOLDOWN_SECONDS / RACE_TICK_SECONDS)
    this.previousPresentationTick = null
    this.presentationDiscontinuities.clear()
    this.publishRecovery(state, recovered)
  }

  private publishRecovery(state: RaceState, recovered: RaceState): void {
    const before = state.vehicles.find((vehicle) => vehicle.player)
    const after = recovered.vehicles.find((vehicle) => vehicle.player)
    if (!before || !after) return
    this.playerRecoveryRevision++
    this.recording?.recover(before, after, state.elapsed)
    recoverSoloDriftGhost(this.current.setup, before, after, state.elapsed)
    this.proofCapture?.acceptedRecovery()
    this.diagnostics?.manualReset(recovered, after.id)
    this.activeNearby()?.recovered()
    this.timing.recover()
    this.publish(this.buildSnapshot(this.current.track, this.current.setup, recovered, this.current.result))
  }

  setPaused(paused: boolean): void {
    if (this.destroyed) return
    if (paused) this.dependencies.feedback.silenceContinuous()
    const state = this.current.state
    if (!state || state.paused === paused) return
    if (paused) this.flushDrivingTime()
    this.previousPresentationTick = null
    this.presentationDiscontinuities.clear()
    this.remainder = 0
    this.publish(
      this.buildSnapshot(
        this.current.track,
        this.current.setup,
        { ...state, paused },
        this.current.result,
      ),
    )
  }

  setStartGate(pending: (runId: number) => boolean): void {
    this.startGate = pending
  }

  private waitForStart(state: RaceState): boolean {
    if (state.phase !== 'countdown') return false
    const { setup, telemetry } = this.current
    // A staged Nearby race never runs before the host has scheduled GO.
    if (setup?.mode === 'nearby') return this.startsAt === undefined
    if (setup?.cupTraining || setup?.editorTestDrive || !this.startGate?.(this.runId)) return false
    if (!telemetry.waitingForStart) this.publish({ ...this.current, telemetry: { ...telemetry, waitingForStart: true } })
    return true
  }

  advance(deltaSeconds: number, input: DriverInput): void {
    let state = this.current.state
    if (!state || state.paused || this.destroyed ||
        !Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return
    if (state.phase === 'finished') {
      this.advanceFinishingRivals(state, deltaSeconds)
      return
    }
    if (this.waitForStart(state)) return
    const nearby = this.activeNearby()
    const previouslyMissedGate = state.missedCheckpoint?.gate

    const countdown = this.advanceCountdown(state, deltaSeconds)
    state = countdown.state
    this.accumulateRaceTime(state, countdown)
    const secondsLeft = this.nearbyDriftSecondsLeft(state)
    if (!countdown.changed && !this.hasTickTime(secondsLeft)) return
    const tickProgress = this.stepRaceTicks(state, input, nearby, secondsLeft)
    this.recordDrivingTicks(state, tickProgress)
    this.completeTickAdvance(tickProgress, input, nearby, previouslyMissedGate)
  }

  private recordDrivingTicks(state: RaceState, progress: RaceTickProgress): void {
    const setup = this.current.setup
    if (!this.dependencies.drivingTicks || !progress.stepped || this.current.result || !setup) return
    if (!countsDrivingTime(setup) || this.privateProof || !this.canSaveRaceRecords()) return
    if (setup.cupPractice && !this.proofCapture) return
    if (state.vehicles.some(vehicle => vehicle.player && vehicle.finishedAt === null))
      this.dependencies.drivingTicks(progress.state.tick - state.tick)
  }

  private flushDrivingTime(): void {
    if (!isTransientPreview(this.current.setup)) this.dependencies.flushDrivingTime?.()
  }

  private accumulateRaceTime(state: RaceState, countdown: CountdownAdvance): void {
    const retainedTime = Math.min(countdown.runningTime, MAX_CATCH_UP)
    if (countdown.nearbyElapsed !== undefined) {
      if (state.phase === 'running' && this.current.setup?.driftTrial) {
        const projectedElapsed = state.elapsed + this.remainder + this.nearbyTimingOffset
        const { stepTime, droppedTime } = alignNearbyDriftFrame(countdown.nearbyElapsed, projectedElapsed, countdown.runningTime, MAX_CATCH_UP)
        this.nearbyTimingOffset += droppedTime
        this.remainder += stepTime
        return
      }
      this.nearbyTimingOffset += countdown.runningTime - retainedTime
      const projectedElapsed = state.elapsed + this.remainder + retainedTime + this.nearbyTimingOffset
      const unreportedTime = countdown.nearbyElapsed - projectedElapsed
      if (unreportedTime >= NEARBY_CLOCK_RESET_SECONDS) this.nearbyTimingOffset += unreportedTime
    }
    this.remainder += retainedTime
  }

  private nearbyDriftSecondsLeft(state: RaceState): number | undefined {
    const trial = this.startsAt === undefined ? undefined : this.current.setup?.driftTrial
    return trial && trial.timeLimitSeconds - state.elapsed - this.nearbyTimingOffset
  }

  private hasTickTime(secondsLeft: number | undefined): boolean {
    return this.remainder + TICK_EPSILON >= Math.min(RACE_TICK_SECONDS, secondsLeft ?? Infinity)
  }

  private completeTickAdvance(
    progress: RaceTickProgress, input: DriverInput, nearby: RaceSessionDependencies['nearby'],
    previouslyMissedGate: number | undefined,
  ): void {
    const state = this.finalizeTickState(progress, previouslyMissedGate)
    if (state.phase === 'finished') this.remainder = 0
    const reason = progress.events.find((event) => event.type === 'race-finished')?.reason
    const resultState = reason === 'water' ? withoutPlayerFinish(state) : state
    let result = this.createCurrentResult(resultState, reason)
    if (nearby) result = this.updateRoom(nearby, resultState, result, progress.nearbyFinishTime)
    if (progress.stepped) routeRaceFeedback(this.dependencies.feedback, resultState, input, progress)
    if (result && !this.current.result) result = this.finishPlayerRun(result, resultState)
    const nextSnapshot = this.buildSnapshot(this.current.track, this.current.setup, resultState, result)
    this.emitPositionChange(nextSnapshot)
    this.publish(nextSnapshot)
  }

  private updateRoom(nearby: NearbySessionRace, state: RaceState, result: RaceResult | null, finishTime: number | undefined) {
    const { setup } = this.current
    if (result && setup?.party) return result
    return updateNearbyRound(nearby, state, result, {
      alreadyFinished: this.current.result !== null, finishTime,
      elapsedOffset: this.nearbyTimingOffset, banked: setup?.driftTrial?.read().score.banked,
    })
  }

  private finalizeTickState({ state, stepped, peakShake }: RaceTickProgress, previousGate: number | undefined): RaceState {
    if (state.phase === 'running' && state.missedCheckpoint && state.missedCheckpoint.gate !== previousGate) {
      this.dependencies.feedback.handle({ type: 'ui', emphasis: 'danger' })
    }
    return stepped && !Object.is(state.cameraHints.shake, peakShake)
      ? { ...state, cameraHints: { ...state.cameraHints, shake: peakShake } } : state
  }

  private createCurrentResult(state: RaceState, terminalReason: RaceResult['outcome'] | undefined): RaceResult | null {
    if (state.phase !== 'finished') return null
    const { setup } = this.current
    return this.current.result ?? createRaceResult({
      track: this.current.track, setup, state, terminalReason,
      scoreStore: this.dependencies.scoreStore, recordScores: this.canSaveRaceRecords(), now: this.now, splits: this.timing.accepted,
      bestGhostTime: this.bestGhost?.time,
      ...(this.bestGhost?.playerTuning ? { ghostPlayerTuning: this.bestGhost.playerTuning } : {}),
    })
  }

  private finishPlayerRun(result: RaceResult, state: RaceState): RaceResult {
    this.flushDrivingTime()
    this.proofCapture?.finish(result.outcome === 'finished' && result.playerTime !== null)
    this.updateTrainingBestRace(result)
    captureSoloDriftFinish(this.current.setup, result, state)
    if (result.outcome === 'finished' && state.vehicles.some(isRivalRacing)) {
      this.rivalFinishRemaining = RIVAL_FINISH_SECONDS
      result = { ...result, rivalsFinishing: true }
    }
    result = this.saveFinishedGhost(result, state)
    routeFinishFeedback(this.dependencies.feedback, result, this.current.setup?.playground)
    this.recording = null
    return result
  }

  private updateTrainingBestRace(result: RaceResult): void {
    if (!this.current.setup?.cupTraining || this.current.setup.driftTrial || result.outcome !== 'finished' || result.playerTime === null) return
    this.trainingBestRace = Math.min(this.trainingBestRace ?? result.playerTime, result.playerTime)
  }

  private canSaveRaceRecords(): boolean {
    return !this.current.setup?.cupTraining && !this.rehearsalRun && !this.dependencies.rehearsalKey?.()
  }

  private saveFinishedGhost(result: RaceResult, state: RaceState): RaceResult {
    const { track, setup } = this.current
    const player = state.vehicles.find((vehicle) => vehicle.player)
    const store = this.dependencies.ghostStore
    if (!track || !setup || isTrainingOrTestDrive(setup) || setup.mode === 'nearby' || setup.mode === 'boost-practice' ||
        !player || (!store && !setup.cupPractice) || result.outcome !== 'finished' || result.playerTime === null) return result
    const captured = this.captureFinishedGhost(track, setup, player, result.playerTime)
    if (!captured || setup.cupPractice || !store || !this.canSaveRaceRecords()) return result
    const { frames, splits, conditions, appearance } = captured
    const previous = store.load(track, setup)
    const saved = store.record(track, { ...setup, conditions, ...(appearance ? { appearance } : {}) }, result.playerTime, frames, splits)
    const best = store.load(track, setup)
    const failed = !saved && (!previous || result.playerTime < previous.time)
    return { ...result, ghostSaved: saved, ghostSaveFailed: failed, ...(best ? { savedGhostTime: best.time } : {}) }
  }

  private captureFinishedGhost(track: Track, setup: RaceSetup, player: RaceState['vehicles'][number], time: number) {
    const frames = this.recording?.finish(player, time)
    if (!frames) return undefined
    const splits = this.timing.complete(setup.laps)
    const conditions = recordedConditions(track, setup)
    const appearance = this.recording?.appearance
    this.completedGhost = { trackId: track.id, car: setup.car, laps: setup.laps,
      run: { car: setup.car, time, frames, conditions, ...(appearance ? { appearance } : {}),
        ...(setup.playerTuning ? { playerTuning: setup.playerTuning } : {}), ...(splits ? { splits } : {}) } }
    return { frames, splits, conditions, appearance }
  }

  private emitPositionChange(snapshot: RaceSessionSnapshot): void {
    const previous = this.current.telemetry
    const current = snapshot.telemetry
    const positionKnown = snapshot.setup?.mode === 'normal' ||
      (snapshot.setup?.mode === 'nearby' && previous.positionKnown && current.positionKnown)
    if (!positionKnown || previous.phase !== 'running' || current.phase !== 'running' || current.elapsed < 0.7 ||
        current.vehicleCount <= 1 || previous.position === current.position || current.elapsed - this.lastPositionCueAt < 0.65) return
    this.lastPositionCueAt = current.elapsed
    this.dependencies.feedback.handle({ type: 'position-change',
      direction: current.position < previous.position ? 'gain' : 'loss', place: current.position })
  }

  private advanceCountdown(state: RaceState, deltaSeconds: number): CountdownAdvance {
    const nearbyElapsed = this.startsAt === undefined ? undefined : (this.monotonicNow() - this.startsAt) / 1000
    if (state.phase !== 'countdown') return { state, nearbyElapsed, runningTime: deltaSeconds, changed: false }
    const previousCue = countdownCue(state.countdown)
    // Wait until the first real frame before starting local countdown audio.
    if (this.localCountdownCuePending) {
      this.localCountdownCuePending = false
      this.dependencies.feedback.handle({ type: 'countdown', cue: previousCue })
    }
    const remaining = nearbyElapsed === undefined ? state.countdown - deltaSeconds : -nearbyElapsed
    const countdown = Math.max(0, remaining)
    const cue = countdownCue(countdown)
    if (cue !== previousCue) this.dependencies.feedback.handle({ type: 'countdown', cue })
    const runningTime = Math.min(deltaSeconds, Math.max(0, -remaining))
    if (this.startsAt !== undefined) this.nearbyTimingOffset = Math.max(0, -remaining - runningTime)
    return { state: { ...state, countdown, phase: cue === 'go' ? 'running' : 'countdown' }, nearbyElapsed, runningTime, changed: true }
  }

  private stepRaceTicks(state: RaceState, input: DriverInput, nearby: RaceSessionDependencies['nearby'], secondsLeft: number | undefined): RaceTickProgress {
    const progress: RaceTickProgress = {
      state, events: [], stepped: false, peakShake: 0, peakLanding: 0,
      boostIgnited: false, nearbyFinishTime: undefined,
    }
    const trial = this.current.setup?.driftTrial
    while (progress.state.phase === 'running') {
      const tickSecondsLeft = secondsLeft === undefined ? undefined : secondsLeft - (progress.state.elapsed - state.elapsed)
      if (!this.hasTickTime(tickSecondsLeft)) break
      const tickInput = progress.stepped ? { ...input, boostRequested: false } : input
      const before = trial?.read().score
      const result = this.stepOneRaceTick(progress.state, tickInput, nearby, tickSecondsLeft)
      if (trial && before) progress.drift = driftFeedbackForTick(before, trial.read().score, progress.drift)
      progress.state = result.state
      progress.events.push(...result.events)
      progress.boostIgnited ||= result.boostIgnited
      progress.peakLanding = Math.max(progress.peakLanding, result.peakLanding)
      progress.nearbyFinishTime = result.nearbyFinishTime ?? progress.nearbyFinishTime
      progress.peakShake = Math.max(progress.peakShake, progress.state.cameraHints.shake)
      progress.stepped = true
    }
    return progress
  }

  private observePlayerTransition(state: RaceState, before: RaceState['vehicles'][number] | undefined,
    player: RaceState['vehicles'][number] | undefined): void {
    if (player?.manualRecoveryUntilTick === state.tick && state.phase === 'running') {
      this.dependencies.feedback.handle({ type: 'countdown', cue: 'go' })
    }
    if (before && player && player.lap === before.lap && player.nextSector < before.nextSector) this.timing.abandonLap(player.lap)
  }

  private advanceEngine(state: RaceState, input: DriverInput, secondsLeft: number | undefined): ReturnType<RaceStep> {
    const trial = this.current.setup?.driftTrial
    const next = this.proofCapture
      ? this.proofCapture.advance(state, input, trial)
      : trial && secondsLeft !== undefined
        ? trial.stepToDeadline(state, input, this.dependencies.random, secondsLeft - TICK_EPSILON)
        : this.step(state, input, RACE_TICK_SECONDS, this.dependencies.random)
    this.previousPresentationTick = state
    if (this.presentationDiscontinuities.size) this.presentationDiscontinuities.clear()
    for (const event of next.events) {
      if (event.type === 'vehicle-recovered') this.presentationDiscontinuities.add(event.vehicleId)
    }
    const practice = this.current.setup?.sectorPractice
    return practice ? { ...next, state: finishSector(next.state, practice.gate, next.events) } : next
  }

  private stepOneRaceTick(state: RaceState, input: DriverInput, nearby: RaceSessionDependencies['nearby'], secondsLeft: number | undefined): RaceTickResult {
    const before = state.vehicles.find((vehicle) => vehicle.player)
    const next = this.advanceEngine(state, input, secondsLeft)
    state = next.state
    const player = state.vehicles.find((vehicle) => vehicle.player)
    this.invalidateTrainingWaterFinish(next.events)
    const boostIgnited = before?.driftBoost?.phase !== 'active' && player?.driftBoost?.phase === 'active'
    this.observePlayerTransition(state, before, player)
    const nearbyFinishTime = this.processPlayerEvents(next, state, before, player, nearby)
    this.diagnostics?.record(state, next.events, input)
    if (player && state.phase !== 'finished') {
      this.recording?.sample(player, state.elapsed)
      sampleSoloDriftGhost(this.current.setup, player, state.elapsed)
    }
    const peakLanding = landingImpact(before, player)
    this.remainder = Math.max(0, this.remainder - RACE_TICK_SECONDS)
    return { state, events: next.events, boostIgnited, peakLanding, nearbyFinishTime }
  }

  private invalidateTrainingWaterFinish(events: ReturnType<RaceStep>['events']): void {
    // A water terminal and a gate crossing may occur in one tick. Never
    // credit that invalid lap as the training best on the terminal screen.
    if (this.current.setup?.cupTraining && events.some(event => event.type === 'race-finished' && event.reason === 'water')) {
      this.timing.recover()
    }
  }

  private recordPlayerRecovery(state: RaceState, before: RaceState['vehicles'][number] | undefined, player: RaceState['vehicles'][number] | undefined, nearby: RaceSessionDependencies['nearby']): void {
    this.playerRecoveryRevision++
    this.timing.recover()
    nearby?.recovered()
    if (before && player) this.recording?.recover(before, player, state.elapsed)
  }

  private processPlayerEvents(
    next: ReturnType<RaceStep>, state: RaceState, before: RaceState['vehicles'][number] | undefined,
    player: RaceState['vehicles'][number] | undefined, nearby: RaceSessionDependencies['nearby'],
  ): number | undefined {
    let nearbyFinishTime: number | undefined
    for (const event of next.events) {
      if (event.type !== 'vehicle-recovered' && event.type !== 'gate-crossed') continue
      if (event.vehicleId !== player?.id) continue
      if (event.type === 'vehicle-recovered') {
        this.recordPlayerRecovery(state, before, player, nearby)
        continue
      }
      const time = event.time + (this.startsAt === undefined ? 0 : this.nearbyTimingOffset)
      this.timing.accept(event.lap, event.gate, time)
      if (this.startsAt !== undefined && state.phase === 'finished' && event.gate === (state.timingGates?.length ?? 0) + 1) {
        nearbyFinishTime = time
      }
    }
    return nearbyFinishTime
  }

  private advanceFinishingRivals(state: RaceState, deltaSeconds: number): void {
    const { track, setup, result } = this.current
    if (!result || this.rivalFinishRemaining === 0) return
    // Spend only capped simulation time so stalls do not burn the finish window.
    const remainingTime = Math.min(deltaSeconds, MAX_CATCH_UP, this.rivalFinishRemaining)
    this.rivalFinishRemaining -= remainingTime
    if (this.rivalFinishRemaining < TICK_EPSILON) this.rivalFinishRemaining = 0
    this.remainder += remainingTime
    if (this.remainder + TICK_EPSILON < RACE_TICK_SECONDS && this.rivalFinishRemaining > 0) return
    while (this.remainder + TICK_EPSILON >= RACE_TICK_SECONDS) {
      state = stepFinishingRivals(state, this.dependencies.random)
      this.diagnostics?.record(state, [])
      this.remainder = Math.max(0, this.remainder - RACE_TICK_SECONDS)
      if (!state.vehicles.some(isRivalRacing)) {
        this.rivalFinishRemaining = 0
        break
      }
    }
    const snapshot = this.buildSnapshot(track, setup, state, result)
    const rivalsFinishing = this.rivalFinishRemaining > 0
    const standingsChanged = snapshot.standings.some((standing, index) => {
      const before = result.standings[index]
      return standing.id !== before?.id || standing.finishTime !== before.finishTime
    })
    this.publish(rivalsFinishing === result.rivalsFinishing && !standingsChanged
      ? snapshot
      : { ...snapshot, result: { ...result, standings: snapshot.standings, rivalsFinishing } })
  }

  nearbyPaints(): readonly RaceVehicleFinish[] {
    return this.activeNearby()?.paintChoices?.() ?? []
  }

  nearbyGhosts(): readonly NearbyVehiclePose[] {
    const party = this.current.setup?.party
    if (party?.waiting) return []
    const poses = this.activeNearby()?.remotePoses() ?? []
    if (!party) return poses
    const active = (pose: NearbyVehiclePose) => pose.slot !== undefined && party.state.slots.includes(pose.slot)
    return poses.every(active) ? poses : poses.filter(active)
  }

  private activeNearby(): NearbySessionRace | undefined {
    return this.current.setup?.mode === 'nearby' ? this.dependencies.nearby : undefined
  }

  snapshot(): RaceSessionSnapshot {
    return this.current
  }

  presentationState(): RaceState | null {
    const state = this.current.state
    if (state?.phase !== 'running' || state.paused || !this.previousPresentationTick) return state
    return interpolateRaceState(
      this.previousPresentationTick,
      state,
      this.remainder / RACE_TICK_SECONDS,
      this.presentationDiscontinuities,
    )
  }

  /** Sample the replay against the same visual clock as the interpolated local car. */
  presentationGhost(elapsed: number): GhostPose | null | undefined {
    const { state, setup, ghost, ghostTime } = this.current
    if (state?.phase !== 'running' || state.paused || setup?.mode === 'nearby' ||
      elapsed === state.elapsed || !this.bestGhost || ghostTime === undefined) return ghost
    return ghostPoseAt(this.bestGhost, elapsed, this.ghostCursor)
  }

  diagnosticsReport(): RaceDiagnosticsReport | null {
    const { track, setup, result } = this.current
    return track && setup && this.diagnostics
      ? this.diagnostics.report(track, setup, result) : null
  }

  subscribe(listener: (snapshot: RaceSessionSnapshot) => void): Unsubscribe {
    if (this.destroyed) return () => undefined
    return this.events.subscribe(listener)
  }

  destroy(): void {
    if (this.destroyed) return
    this.flushDrivingTime()
    this.dependencies.feedback.silenceContinuous()
    this.current.setup?.party?.destroy()
    this.destroyed = true
    this.previousPresentationTick = null
    this.presentationDiscontinuities.clear()
    this.diagnostics = null
    this.proofCapture = null
    this.events.clear()
  }

  private buildSnapshot(
    track: Track | null,
    setup: RaceSetup | null,
    state: RaceState,
    result: RaceResult | null,
  ): RaceSessionSnapshot {
    const routeKind = normalizeRouteKind(track?.routeKind)
    const ranked = rankVehicles(state.vehicles, state.path.points.length, state.startPathIndex, state.reversed, routeKind)
    const standings = ranked.map(toRaceStanding)
    const player = ranked.find((vehicle) => vehicle.player)
    const nearbyPosition = setup?.mode === 'nearby' && player
      ? this.dependencies.nearby?.livePosition?.(player, state) : null
    const latestSplit = this.timing.accepted.at(-1)
    const elapsed = this.snapshotElapsed(setup, state, result)
    return {
      runId: this.runId,
      playerRecovered: this.playerRecoveryRevision > 0,
      playerRecoveryRevision: this.playerRecoveryRevision,
      recoveryCooldownUntilTick: this.recoveryCooldownUntilTick,
      track,
      setup,
      state,
      standings,
      result,
      ...(this.personalGhostTime === undefined ? {} : { personalGhostTime: this.personalGhostTime }),
      ...this.snapshotGhost(setup, elapsed),
      telemetry: this.snapshotTelemetry(setup, state, ranked, { player, nearbyPosition, latestSplit, elapsed, routeKind }),
    }
  }

  private snapshotElapsed(setup: RaceSetup | null, state: RaceState, result: RaceResult | null): number {
    return result?.playerTime ?? (setup?.mode === 'nearby'
      ? nearbyTimelineElapsed(state, setup, result, this.dependencies.nearby, this.nearbyTimingOffset + this.remainder) : state.elapsed)
  }

  private snapshotGhost(setup: RaceSetup | null, elapsed: number): Pick<RaceSessionSnapshot, 'ghost'> & Partial<Pick<RaceSessionSnapshot, 'ghostTime' | 'ghostOrigin'>> {
    const showing = showingGhost(setup)
    const ghost = showing && this.bestGhost ? ghostPoseAt(this.bestGhost, elapsed, this.ghostCursor) : null
    return { ghost, ...(showing && this.bestGhost ? { ghostTime: this.bestGhost.time } : {}),
      ...(showing && this.ghostOrigin ? { ghostOrigin: this.ghostOrigin } : {}) }
  }

  private snapshotTelemetry(
    setup: RaceSetup | null, state: RaceState,
    ranked: ReturnType<typeof rankVehicles>, { player, nearbyPosition, latestSplit, elapsed, routeKind }: { player: ReturnType<typeof rankVehicles>[number] | undefined; nearbyPosition: { readonly position: number; readonly vehicleCount: number } | null | undefined; latestSplit: RaceSplit | undefined; elapsed: number; routeKind: RouteKind },
  ): RaceTelemetry {
    return {
        routeKind,
        routeProgress: this.snapshotRouteProgress(player, state, routeKind, setup),
        ...(latestSplit ? { latestSplit } : {}),
        finishGate: (state.timingGates?.length ?? 0) + 1,
        phase: state.phase,
        waitingForStart: setup?.mode === 'nearby' && state.phase === 'countdown' && this.startsAt === undefined,
        countdown: state.countdown,
        elapsed,
        position: nearbyPosition?.position ?? (player ? ranked.indexOf(player) + 1 : 1),
        positionKnown: setup?.mode !== 'nearby' || nearbyPosition != null,
        vehicleCount: nearbyPosition?.vehicleCount ?? state.vehicles.length,
        lap: player?.lap ?? 0,
        totalLaps: state.totalLaps,
        currentLapTime: this.timing.currentLap(elapsed),
        lastLapTime: this.timing.lastLap,
        bestLapTime: this.timing.bestLap,
        ...(setup?.cupTraining ? { trainingLapGap: this.timing.trainingLapGap, trainingBestRace: this.trainingBestRace } : {}),
        ghostGap: this.timing.gap,
      }
  }

  private snapshotRouteProgress(player: ReturnType<typeof rankVehicles>[number] | undefined, state: RaceState, routeKind: RouteKind, setup: RaceSetup | null): number {
    if (!player) return 0
    const progress = raceProgress(player, state.path.points.length, state.startPathIndex, state.reversed, routeKind)
    // Ranking accumulates completed circuits. The HUD measures the current lap only.
    const previewStart = routeKind === 'point-to-point' && setup?.editorTestDrive ? setup.editorTestDriveStartIndex ?? 0 : 0
    const start = routeKind === 'circuit' ? player.lap * state.path.points.length : previewStart
    const length = state.path.points.length - 1 - previewStart
    return Math.max(0, Math.min(1, (progress - start) / Math.max(1, length)))
  }

  private publish(snapshot: RaceSessionSnapshot): void {
    this.current = snapshot
    this.events.publish(snapshot)
  }
}

function recordedConditions(track: Track, setup: RaceSetup): GhostRaceConditions {
  return { difficulty: setup.difficulty, lighting: setup.lighting ?? track.lighting, weather: setup.weather ?? DEFAULT_WEATHER }
}
