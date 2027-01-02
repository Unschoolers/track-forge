import { isRaceLapCount } from '@/domain/race/raceLaps'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkinId'
import type { CarId, DifficultyId, LightingMode, RouteKind, Track, TrackId } from '@/domain/model'
import type { PlayerTuning } from '@/domain/race/playerTuning'
import type { WeatherId } from '@/domain/race/weather'
import type { DriftBoostRules } from '@/domain/race/driftBoost'
import type { RacePhase, RaceOutcome, RaceState } from '@/domain/race/raceState'
import type { GhostRun, GhostPose } from './ghostReplay'
import type { DriftGhost } from './driftGhost'
import type { ScoreEntry } from '@/application/ports/scoreStorage'

export type RaceMode = 'normal' | 'ghost' | 'time-trial' | 'nearby' | 'boost-practice'

import type { GhostOrigin } from '@/domain/race/ghostRaceConditions'
export type { GhostOrigin } from '@/domain/race/ghostRaceConditions'

export interface RaceSetup {
  /** In-memory, untimed by the leaderboard. Never persist the drill or its source. */
  readonly sectorPractice?: { readonly gate: number; readonly source: RaceSetup }
  /** Ephemeral practice-only skin; never a saved entitlement or race preference. */
  readonly skinTrial?: VehicleSkinId
  /** Public Garage preview scoped to this practice run. */
  readonly shopTrial?: ShopAppearance
  /** Editor draft preview. Never contributes to records or progression. */
  readonly editorTestDrive?: true
  readonly party?: import('../party/partyRound').PartyRound
  readonly driftTrial?: import('@/domain/race/driftTrial').DriftTrial
  readonly soloDriftGhost?: DriftGhost
  /** Published Arcade attempt. Practice only and never manually recoverable. */
  readonly arcade?: true
  readonly playground?: import('@/domain/playground/model').PlaygroundRun
  readonly editorTestDriveStartIndex?: number
  /** Owner-only private Cup test; never contributes to records or progression. */
  readonly cupPractice?: true
  /** Frozen mixed Cup rules for verified play and local training. */
  readonly mixedCup?: true
  /** Public, local-only training of one published Cup round. Never a competitive run. */
  readonly cupTraining?: true
  readonly showBestGhost?: boolean
  /** Selects the ghost source for creator tracks; defaults to the personal best. */
  readonly ghostOpponent?: 'personal' | 'creator'
  /** Explicit remote opponent; null never falls back to a local personal best. */
  readonly weeklyGhost?: GhostRun | null
  readonly weeklyGhostName?: string
  readonly playerTuning?: PlayerTuning
  readonly lighting?: LightingMode
  /** Presentation-only; absent in legacy races means clear weather. */
  readonly weather?: WeatherId
  readonly car: CarId
  readonly difficulty: DifficultyId
  readonly laps: number
  readonly mode?: RaceMode
  /** Fixed for retry. New quick races get a fresh order from the controller. */
  readonly gridPositions?: readonly number[]
  /** Frozen for this run; omitted for ordinary races. */
  readonly driftBoostRules?: DriftBoostRules
}

/** Test drives have no effect on records, ghosts or progression. */
export function isRaceTestDrive(setup: RaceSetup | null | undefined): boolean {
  return Boolean(setup?.sectorPractice || setup?.skinTrial || setup?.shopTrial || setup?.editorTestDrive || setup?.arcade)
}

export function usesEditorApproach(setup: RaceSetup | null): boolean {
  return Boolean(setup?.editorTestDrive && !setup.driftTrial)
}

export function isTransientPreview(setup: RaceSetup | null): boolean {
  return Boolean(setup?.sectorPractice || setup?.shopTrial || setup?.editorTestDrive || setup?.arcade || setup?.cupTraining)
}

export interface RaceSplit { readonly lap: number; readonly gate: number; readonly time: number }

export interface RaceTelemetry {
  readonly routeKind?: RouteKind
  readonly routeProgress?: number
  readonly latestSplit?: RaceSplit
  readonly finishGate?: number
  readonly phase: RacePhase
  readonly waitingForStart?: boolean
  readonly countdown: number
  readonly elapsed: number
  readonly position: number
  readonly positionKnown?: boolean
  readonly vehicleCount: number
  readonly lap: number
  readonly totalLaps: number
  readonly currentLapTime?: number | null
  readonly lastLapTime?: number | null
  readonly bestLapTime?: number | null
  /** Completed valid training lap minus the session best before that lap. */
  readonly trainingLapGap?: number | null
  /** Best finished race in this training session, carried through retries. */
  readonly trainingBestRace?: number | null
  readonly ghostGap?: number | null
}

export interface RaceStanding {
  readonly id: string
  readonly car: CarId
  readonly player: boolean
  readonly place: number
  readonly finishTime: number | null
  readonly lap: number
}

export interface RaceResult {
  readonly practiceOnly?: true
  readonly playerTuning?: PlayerTuning
  readonly ghostPlayerTuning?: PlayerTuning
  readonly mode?: RaceMode
  readonly routeKind?: RouteKind
  readonly splits?: readonly RaceSplit[]
  readonly finishGate?: number
  readonly outcome: RaceOutcome | 'abandoned' | 'timeout'
  readonly trackId: TrackId
  readonly trackName: string
  readonly playerPlace: number
  readonly playerTime: number | null
  readonly newRecord: boolean
  readonly previousBestTime?: number
  readonly scoreSaveFailed?: boolean
  readonly standings: readonly RaceStanding[]
  readonly rivalsFinishing?: boolean
  readonly highScores: readonly ScoreEntry[]
  readonly ghostTime?: number
  readonly ghostSaved?: boolean
  readonly ghostSaveFailed?: boolean
  readonly savedGhostTime?: number
}

export interface RaceSessionSnapshot {
  /** Changes for every new race, including a rematch on the same circuit. */
  readonly runId?: number
  /** True after any accepted player recovery (manual or automatic) in this run. */
  readonly playerRecovered?: boolean
  /** Increments on each accepted recovery for render-only continuity breaks within a run. */
  readonly playerRecoveryRevision?: number
  /** Running tick at which a new manual recovery request is accepted. */
  readonly recoveryCooldownUntilTick?: number
  readonly track: Track | null
  readonly setup: RaceSetup | null
  readonly state: RaceState | null
  readonly telemetry: RaceTelemetry
  readonly standings: readonly RaceStanding[]
  readonly result: RaceResult | null
  /** Origin of the replay actually selected for this run. */
  readonly ghostOrigin?: GhostOrigin
  readonly ghost?: GhostPose | null
  readonly ghostTime?: number
  /** Personal PB captured when a creator ghost race starts. */
  readonly personalGhostTime?: number
}

export function cupTrainingSetup(setup: RaceSetup): RaceSetup {
  if (!setup.cupTraining) return setup
  if (setup.cupPractice || isRaceTestDrive(setup) || !isRaceLapCount(setup.laps)) {
    throw new Error('Invalid Cup Training setup.')
  }
  return { ...setup, mode: 'time-trial' }
}

export function isTrainingOrTestDrive(setup: RaceSetup): boolean {
  return Boolean(setup.cupTraining || isRaceTestDrive(setup))
}

export function oneRunForOpenRoute(track: Track, setup: RaceSetup): RaceSetup {
  return track.routeKind === 'point-to-point' && setup.laps !== 1 ? { ...setup, laps: 1 } : setup
}

export function resolvedRaceSetup(track: Track, setup: RaceSetup, routeKind: RouteKind, ghost: GhostRun | null): RaceSetup & { mode: RaceMode } {
  let mode = setup.mode ?? 'normal'
  if (mode === 'ghost' && !ghost) mode = routeKind === 'point-to-point' ? 'time-trial' : 'normal'
  return { ...setup, lighting: setup.lighting ?? track.lighting, mode }
}

export function externalTarget(track: Track, setup: RaceSetup): boolean {
  return Boolean(track.inboxChallengeOrigin) || setup.ghostOpponent === 'creator'
}

export function showingGhost(setup: RaceSetup | null): boolean {
  return !!setup && (setup.mode === 'ghost' || !!setup.showBestGhost || setup.weeklyGhost != null || !!setup.soloDriftGhost?.previous)
}
