import type { VerifiedCupRival } from '@/domain/race/verifiedCupRival'
import { isDigest, object, personalHash } from '@/application/progression/cloudProgressWire'
import { decodeCupPlayerTuning, decodeReplaySetup, sameCupPlayerTuning, type CupReplayContext } from '@/domain/race/replayContract'
import { createPlayerTuning, type PlayerTuning } from '@/domain/race/playerTuning'
import { DEFAULT_PLAYER_BUILDS, type PlayerBuilds } from '@/domain/race/playerStatAllocation'
import { cupRoundRaceSettings } from '@/domain/race/cupRoundSettings'
import { cupDriftSeconds, decodeMixedCupRoundResult, type MixedCupCalibration, type MixedCupRoundResult } from '@/domain/race/mixedCup'
import { cupAllowsTuning, LEGACY_CUP_SESSION_LIMIT, MAX_VERIFIED_CUP_RESTARTS, MAX_VERIFIED_CUP_STARTS, TUNED_CUP_TUNING_REVISION, type CupSnapshot, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import type { RankedRaceSession } from '@/application/progression/rankedRaceTransport'
import { decodeCreatorGhostChallenge } from '@/domain/track/creatorGhostChallenge'
import { validCupName } from '@/domain/race/cupLeaderboard'
import type { Track } from '@/domain/model'

const statuses = ['ready', 'issued', 'staged', 'pending', 'finalizing', 'complete', 'abandoning', 'withdrawn', 'closed'] as const
const MICROS_PER_MILLISECOND = 1000
type Status = typeof statuses[number]
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
export interface OfficialAttempt {
  readonly attemptId: string
  readonly physicsVersion: string
  readonly status: Status
  readonly roundTimesMs: readonly number[]
  readonly mixedRoundResults?: readonly MixedCupRoundResult[]
  readonly remainingStarts: number
  readonly remainingRestarts: number
  readonly roundRestartRequired: boolean
  readonly session: unknown
  readonly playerTuning?: PlayerTuning
}

function isStatus(value: unknown): value is Status {
  return statuses.some(status => status === value)
}

function validTimes(value: unknown, count: number): value is number[] {
  return Array.isArray(value) && value.length <= count && value.every(time => Number.isSafeInteger(time) && time > 0 && time <= 300_000)
}

function validAllowance(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum
}

function validRestartAllowance(row: Record<string, unknown>): row is Record<string, unknown> &
    Pick<OfficialAttempt, 'remainingStarts' | 'remainingRestarts' | 'roundRestartRequired'> {
  return validAllowance(row.remainingStarts, MAX_VERIFIED_CUP_STARTS - 1) &&
    validAllowance(row.remainingRestarts, MAX_VERIFIED_CUP_RESTARTS) && typeof row.roundRestartRequired === 'boolean'
}

export function officialAttemptSessionId(attempt: OfficialAttempt): string | undefined {
  return object(attempt.session) && uuid(attempt.session.sessionId) ? attempt.session.sessionId : undefined
}

/** Capture an explicit factory allocation as well as a customized build. */
export function savedOfficialCupTuning(configuration: WeeklyCupConfiguration, builds: PlayerBuilds | undefined): PlayerTuning | undefined {
  const { snapshot } = configuration
  return cupAllowsTuning(snapshot) ? createPlayerTuning({ revision: TUNED_CUP_TUNING_REVISION,
    allocation: (builds ?? DEFAULT_PLAYER_BUILDS)[snapshot.car] }) : undefined
}

export function finishedOfficialCupRun(attempt: OfficialAttempt): boolean {
  return attempt.status === 'complete' || attempt.status === 'abandoning'
}

export function activeOfficialCupAttempt(attempt: OfficialAttempt | null): attempt is OfficialAttempt {
  return attempt !== null && !['complete', 'abandoning', 'withdrawn', 'closed'].includes(attempt.status)
}

function validAttemptIdentity(row: unknown, configuration: WeeklyCupConfiguration): row is Record<string, unknown> &
    Pick<OfficialAttempt, 'attemptId' | 'physicsVersion' | 'status'> {
  return object(row) && row.week === configuration.snapshot.week && row.revision === configuration.revision &&
    uuid(row.attemptId) && isDigest(row.physicsVersion) && isStatus(row.status)
}

function validAttemptProgress(row: Record<string, unknown>, count: number): row is Record<string, unknown> &
    Pick<OfficialAttempt, 'roundTimesMs' | 'remainingStarts' | 'remainingRestarts' | 'roundRestartRequired'> {
  return row.roundCount === count && validTimes(row.roundTimesMs, count) &&
    validAllowance(row.remainingSessions, LEGACY_CUP_SESSION_LIMIT) && validRestartAllowance(row)
}

function decodeMixedProgress(row: Record<string, unknown>, times: readonly number[], cup: CupSnapshot): readonly MixedCupRoundResult[] {
  const { mixedRoundResults } = row
  if (row.scoring !== cup.scoring || !Array.isArray(mixedRoundResults) || mixedRoundResults.length !== times.length)
    throw new Error('Invalid mixed Cup progress.')
  const rows: readonly unknown[] = mixedRoundResults
  return Array.from(rows, (value, index) => {
    const result = decodeMixedCupRoundResult(value, index, cup.calibration)
    if (!result) throw new Error('Invalid mixed Cup round result.')
    if (result.kind === 'race' && Math.max(1, Math.round(result.timeMicros / MICROS_PER_MILLISECOND)) !== times[index])
      throw new Error('Mixed Cup round time differs from the attempt.')
    return result
  })
}

export function decodeOfficialAttempt(value: unknown, configuration: WeeklyCupConfiguration): OfficialAttempt | null {
  if (!object(value) || value.protocol !== 1) throw new Error('Invalid verified Cup response.')
  if (value.attempt === null) return null
  const row = value.attempt
  const cup = configuration.snapshot
  if (!validAttemptIdentity(row, configuration) || !validAttemptProgress(row, cup.trackIds.length))
    throw new Error('Invalid verified Cup attempt.')
  const playerTuning = decodeCupPlayerTuning(row.playerTuning)
  if (cupAllowsTuning(cup) ? playerTuning?.revision !== TUNED_CUP_TUNING_REVISION : Object.hasOwn(row, 'playerTuning'))
    throw new Error('Invalid verified Cup build.')
  const mixedRoundResults = cup.calibration ? decodeMixedProgress(row, row.roundTimesMs, cup) : undefined
  return { ...(playerTuning ? { playerTuning } : {}), ...(mixedRoundResults ? { mixedRoundResults } : {}),
    attemptId: row.attemptId, physicsVersion: row.physicsVersion, status: row.status,
    roundTimesMs: row.roundTimesMs, remainingStarts: row.remainingStarts, remainingRestarts: row.remainingRestarts,
    roundRestartRequired: row.roundRestartRequired, session: row.session }
}

type OfficialSubmission = { readonly attempt: OfficialAttempt } & (
  { readonly status: 'pending' | 'cancelled' | 'rejected' } |
  { readonly status: 'verified'; readonly timeMs: number; readonly result?: MixedCupRoundResult }
)

function matchingMixedResult(value: unknown, expected: MixedCupRoundResult | undefined, index: number, calibration: MixedCupCalibration | undefined): MixedCupRoundResult {
  const result = decodeMixedCupRoundResult(value, index, calibration)
  if (result?.kind === 'race' && expected?.kind === 'race' && result.timeMicros === expected.timeMicros) return result
  if (result?.kind === 'drift' && expected?.kind === 'drift' && result.score === expected.score) return result
  throw new Error('Verified Cup result differs from the attempt.')
}

function verifiedSubmission(attempt: OfficialAttempt, submission: Record<string, unknown>, roundIndex: number, calibration: MixedCupCalibration | undefined): OfficialSubmission {
  const timeMs = attempt.roundTimesMs[roundIndex]
  if (timeMs === undefined || submission.timeMs !== timeMs)
    throw new Error('Verified Cup submission time differs from the attempt.')
  const rounds = attempt.mixedRoundResults
  return { attempt, status: 'verified', timeMs,
    ...(rounds ? { result: matchingMixedResult(submission.result, rounds[roundIndex], roundIndex, calibration) } : {}) }
}

export function decodeOfficialSubmission(value: unknown, configuration: WeeklyCupConfiguration, ticket: RankedRaceSession): OfficialSubmission {
  const attempt = decodeOfficialAttempt(value, configuration)
  const cup = ticket.setup.cup
  if (!attempt || !cup || attempt.attemptId !== cup.attemptId || !sameCupPlayerTuning(attempt.playerTuning, ticket.setup.playerTuning))
    throw new Error('Cup attempt changed on another device. Reopen the Cup.')
  const submission = object(value) ? value.submission : undefined
  if (!object(submission) || submission.sessionId !== ticket.sessionId)
    throw new Error('Invalid verified Cup submission identity.')
  switch (submission.status) {
    case 'pending': case 'cancelled': case 'rejected':
      return { attempt, status: submission.status }
    case 'verified': return verifiedSubmission(attempt, submission, cup.roundIndex, configuration.snapshot.calibration)
    default: throw new Error('Invalid verified Cup submission status.')
  }
}

function validRoundSession(value: unknown, attempt: OfficialAttempt, trackId: string, contentDigest: string): value is Record<string, unknown> &
    Pick<RankedRaceSession, 'sessionId' | 'issuedAt' | 'expiresAt'> {
  return object(value) && uuid(value.sessionId) && value.trackId === trackId && value.revision === contentDigest &&
    value.physicsVersion === attempt.physicsVersion && typeof value.issuedAt === 'number' && Number.isSafeInteger(value.issuedAt) &&
    typeof value.expiresAt === 'number' && value.expiresAt === value.issuedAt + 900_000
}

function sameRoundIdentity(context: CupReplayContext, attemptId: string, revision: string, roundIndex: number): boolean {
  return context.attemptId === attemptId && context.revision === revision && context.roundIndex === roundIndex
}

function decodeRoundSetup(value: unknown, attempt: OfficialAttempt, configuration: WeeklyCupConfiguration, track: Track): RankedRaceSession['setup'] {
  const setup = decodeReplaySetup(value)
  const round = attempt.roundTimesMs.length
  const cup = configuration.snapshot
  const settings = cupRoundRaceSettings(cup.roundSettings, round, track.lighting)
  const driftSeconds = cupDriftSeconds(cup.calibration, round)
  if (!setup?.cup || setup.car !== cup.car || setup.laps !== settings.laps ||
      !sameRoundIdentity(setup.cup, attempt.attemptId, configuration.revision, round) ||
      setup.cup.lighting !== settings.lighting || setup.cup.weather !== settings.weather || setup.cup.driftSeconds !== driftSeconds ||
      !sameCupPlayerTuning(setup.playerTuning, attempt.playerTuning))
    throw new Error('Verified Cup ticket differs from the frozen course.')
  return setup
}

export async function officialRoundTicket(attempt: OfficialAttempt, configuration: WeeklyCupConfiguration,
  track: Track, contentDigest: string): Promise<RankedRaceSession> {
  const expectedTrack = await personalHash(JSON.stringify(['weekly-cup-course', track.id]))
  const value = attempt.session
  if (!validRoundSession(value, attempt, expectedTrack, contentDigest)) throw new Error('Invalid verified Cup session.')
  const setup = decodeRoundSetup(value.setup, attempt, configuration, track)
  return { sessionId: value.sessionId, trackId: expectedTrack, revision: contentDigest, physicsVersion: attempt.physicsVersion,
    issuedAt: value.issuedAt, expiresAt: value.expiresAt, setup }
}


/** Only the server-selected replay may be rendered. Its frames never enter
 * the control tape or physics engine. Keep one projection pinned per run. */
type RivalRound = Pick<RankedRaceSession['setup'], 'car' | 'laps'> & { readonly roundIndex: number }

export function decodeOfficialRival(value: unknown, configuration: WeeklyCupConfiguration, round: RivalRound,
  rival: VerifiedCupRival, projection?: string) {
  if (!object(value) || value.rival !== rival.kind || !Object.hasOwn(value, 'leader'))
    throw new Error('Invalid verified Cup rival response.')
  if (value.leader === null) return null
  const leader = value.leader
  const index = round.roundIndex
  if (!object(leader) || leader.roundIndex !== index ||
      leader.trackId !== configuration.snapshot.trackIds[index] || leader.revision !== configuration.revision ||
      !isDigest(leader.projectionId) || (projection !== undefined && leader.projectionId !== projection) ||
      !validCupName(leader.name) || typeof leader.content !== 'string' || new TextEncoder().encode(leader.content).byteLength > 1_000_000)
    throw new Error('Verified Cup rival changed or is invalid.')
  return { run: decodeRivalFrames(leader.content, round), name: leader.name, projectionId: leader.projectionId }
}

function decodeRivalFrames(raw: string, round: RivalRound) {
  const content: unknown = JSON.parse(raw)
  if (!object(content) || content.version !== 1 || !isDigest(content.leaderboardId) || content.car !== round.car)
    throw new Error('Invalid verified Cup rival replay.')
  const run = decodeCreatorGhostChallenge({ ...content, laps: round.laps })
  if (!run || run.time > 300) throw new Error('Invalid verified Cup rival frames.')
  return run
}
