import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { cupDriftSeconds, type MixedCupCalibration } from '../../../../src/domain/race/mixedCup.js'
import { randomUUID } from 'node:crypto'
import { cupRoundRaceSettings, MAX_CUP_ROUND_LAPS, type CupRoundSettings } from '../../../../src/domain/race/cupRoundSettings.js'
import { isLightingMode } from '../../../../src/domain/race/ghostRaceConditions.js'
import { decodeRemoteCupCourse, MAX_CUP_COURSE_BYTES, type RemoteCupCourse } from '../../../../src/domain/race/remoteCupCourse.js'
import { cupAllowsTuning, decodeWeeklyCupConfiguration, TUNED_CUP_TUNING_REVISION, type CupSnapshot, type WeeklyCupConfiguration } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { decodeCupPlayerTuning, sameCupPlayerTuning, type PlayerTuning } from '../../../../src/domain/race/replayContract.js'
import type { CarId } from '../../../../src/domain/carId.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { RaceProofSession } from '../verification/replayVerification.js'
import { digest, isDigest } from '../tracks/trackBackup.js'
import { cupSnapshotRevision } from './historicalCupManifest.js'
import type { CupTiming } from '../../../../src/domain/race/cupTiming.js'

export interface CupAttemptRound {
  readonly courseId: string
  readonly contentDigest: string
  readonly settings: CupRoundSettings
  readonly driftSeconds?: number
}

export interface CupAttempt {
  readonly id: string
  readonly userId: string
  readonly week: number
  readonly revision: string
  readonly physicsVersion: string
  readonly car: CarId
  readonly playerTuning?: PlayerTuning
  readonly calibration?: MixedCupCalibration
  readonly timing?: CupTiming
  readonly issuedAt: number
  readonly endsAt: number
  readonly rounds: readonly CupAttemptRound[]
}

interface AttemptSource {
  readonly userId: string
  readonly configuration: WeeklyCupConfiguration
  readonly courses: readonly RemoteCupCourse[]
  readonly physicsVersion: string
  readonly now: number
  readonly playerTuning?: PlayerTuning | undefined
}

/** A new generation chooses its allocation once; neither older Cups nor
 * historical tuning revisions may opt into a different competitive ruleset. */
function decodeAttemptTuning(snapshot: CupSnapshot, requested: unknown): PlayerTuning | null | undefined {
  if (!cupAllowsTuning(snapshot)) return requested === undefined ? undefined : null
  const tuning = decodeCupPlayerTuning(requested)
  return tuning?.revision === TUNED_CUP_TUNING_REVISION ? tuning : null
}

export function validCupAttemptTuning(snapshot: CupSnapshot, requested: unknown): boolean {
  return decodeAttemptTuning(snapshot, requested) !== null
}

export function cupAttemptTuning(snapshot: CupSnapshot, requested?: PlayerTuning): PlayerTuning | undefined {
  const tuning = decodeAttemptTuning(snapshot, requested)
  if (tuning === null) throw new HttpError(HTTP_STATUS.badRequest, cupAllowsTuning(snapshot)
    ? 'Choose a valid Cup tuning before racing.' : 'This Cup uses stock performance.')
  return tuning
}

/** Retry of the initial command may repeat the same choice. Existing
 * generations otherwise use their own immutable allocation. */
export function requireSameAttemptTuning(attempt: CupAttempt, requested?: PlayerTuning): void {
  if (requested !== undefined && !sameCupPlayerTuning(attempt.playerTuning, requested))
    throw new HttpError(HTTP_STATUS.conflict, 'Cup tuning is locked for the current run.')
}

function readFrozenCupTrack(course: RemoteCupCourse, expectedId: string | undefined) {
  if (!decodeRemoteCupCourse(course) || course.trackId !== expectedId ||
      Buffer.byteLength(course.content, 'utf8') > MAX_CUP_COURSE_BYTES ||
      digest(course.content) !== course.contentDigest) throw new Error('Invalid frozen Cup course identity.')
  const value: unknown = JSON.parse(course.content)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid frozen Cup course.')
  const track = value as Record<string, unknown>
  if (track.id !== course.trackId || track.origin !== 'seeded' || !isLightingMode(track.lighting))
    throw new Error('Invalid frozen Cup course.')
  return { routeKind: track.routeKind, lighting: track.lighting }
}

export function frozenCupAttemptRound(course: RemoteCupCourse, snapshot: CupSnapshot, index: number): CupAttemptRound {
  const { lighting, routeKind } = readFrozenCupTrack(course, snapshot.trackIds[index])
  const settings = cupRoundRaceSettings(snapshot.roundSettings, index, lighting)
  if (settings.laps > MAX_CUP_ROUND_LAPS || (routeKind === 'point-to-point' && settings.laps !== 1))
    throw new Error('Unsupported verified Cup lap count.')
  const driftSeconds = cupDriftSeconds(snapshot.calibration, index)
  return Object.freeze({ courseId: course.trackId, contentDigest: course.contentDigest, settings: Object.freeze({ ...settings }),
    ...(driftSeconds === undefined ? {} : { driftSeconds }) })
}

function freezeCalibration(calibration: MixedCupCalibration): MixedCupCalibration {
  if (!('rounds' in calibration)) return Object.freeze({ ...calibration })
  const rounds = calibration.rounds.map(target => Object.freeze({ ...target }))
  return Object.freeze({ rounds: Object.freeze(rounds) })
}

function validateAttemptSource(source: AttemptSource): WeeklyCupConfiguration {
  const configuration = decodeWeeklyCupConfiguration(source.configuration)
  if (configuration?.source !== 'published' || cupSnapshotRevision(configuration.snapshot) !== configuration.revision ||
      source.courses.length !== configuration.snapshot.trackIds.length || !isPlayerId(source.userId) ||
      !Number.isSafeInteger(source.now) || !isDigest(source.physicsVersion)) throw new Error('Invalid Cup attempt source.')
  return configuration
}

/** Internal contract only: callers must resolve the active published manifest,
 * effective window and exact frozen courses on the server. Never deserialize
 * an AttemptSource from a player request. No session is persisted here. */
export function createCupAttempt(source: AttemptSource): CupAttempt {
  const { userId, now, courses, physicsVersion } = source
  const configuration = validateAttemptSource(source)
  const { snapshot, revision } = configuration
  const window = configuration.effectiveWindow ?? snapshot
  if (now < window.startsAt || now >= window.endsAt) throw new Error('Cup is not active.')
  const rounds = courses.map((course, index) => frozenCupAttemptRound(course, snapshot, index))
  const playerTuning = cupAttemptTuning(snapshot, source.playerTuning)
  return Object.freeze({ id: randomUUID(), userId, week: snapshot.week, revision, physicsVersion,
    car: snapshot.car, issuedAt: now, endsAt: window.endsAt, rounds: Object.freeze(rounds),
    ...(snapshot.calibration ? { calibration: freezeCalibration(snapshot.calibration) } : {}),
    ...(snapshot.timing ? { timing: snapshot.timing } : {}),
    ...(playerTuning ? { playerTuning } : {}) })
}

interface RoundContext {
  readonly userId: string
  readonly roundIndex: number
  readonly activeWeek: number
  readonly activeRevision: string
  readonly physicsVersion: string
  readonly now: number
}

function roundReplaySetup(attempt: CupAttempt, round: CupAttemptRound, roundIndex: number): Pick<RaceProofSession['setup'], 'car' | 'laps' | 'cup' | 'playerTuning'> {
  return { car: attempt.car, laps: round.settings.laps,
    ...(attempt.playerTuning ? { playerTuning: attempt.playerTuning } : {}),
    cup: { attemptId: attempt.id, revision: attempt.revision, roundIndex,
      lighting: round.settings.lighting, weather: round.settings.weather,
      ...(round.driftSeconds === undefined ? {} : { driftSeconds: round.driftSeconds }) },
  }
}

/** Derive the arguments for createRaceProofSession from trusted state.
 * The subsequent persistence layer must enforce sequential rounds, quotas,
 * expiry, and atomic receipt writes before exposing any route. */
export function cupRoundAuthorization(attempt: CupAttempt, context: RoundContext) {
  const { userId, roundIndex, activeWeek, activeRevision, physicsVersion, now } = context
  if (attempt.userId !== userId || attempt.week !== activeWeek || attempt.revision !== activeRevision ||
      attempt.physicsVersion !== physicsVersion || !Number.isSafeInteger(now) ||
      now < attempt.issuedAt || now >= attempt.endsAt) throw new Error('Cup attempt is no longer authorized.')
  const round = Number.isSafeInteger(roundIndex) && roundIndex >= 0 ? attempt.rounds[roundIndex] : undefined
  if (!round) throw new Error('Invalid Cup round index.')
  return { trackId: digest(JSON.stringify(['weekly-cup-course', round.courseId])),
    revision: round.contentDigest, race: roundReplaySetup(attempt, round, roundIndex) }
}
