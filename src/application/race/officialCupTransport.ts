import type { VerifiedCupRival } from '@/domain/race/verifiedCupRival'
import { isDigest, object, personalHash } from '@/application/progression/cloudProgressWire'
import { decodeCupPlayerTuning, decodeReplaySetup, sameCupPlayerTuning } from '@/domain/race/replayContract'
import { createPlayerTuning, type PlayerTuning } from '@/domain/race/playerTuning'
import { DEFAULT_PLAYER_BUILDS, type PlayerBuilds } from '@/domain/race/playerStatAllocation'
import { cupRoundRaceSettings } from '@/domain/race/cupRoundSettings'
import { cupAllowsTuning, LEGACY_CUP_SESSION_LIMIT, MAX_VERIFIED_CUP_RESTARTS, MAX_VERIFIED_CUP_STARTS, TUNED_CUP_TUNING_REVISION, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import type { RankedRaceSession } from '@/application/progression/rankedRaceTransport'
import { decodeCreatorGhostChallenge } from '@/domain/track/creatorGhostChallenge'
import { validCupName } from '@/domain/race/cupLeaderboard'
import type { Track } from '@/domain/model'

const statuses = ['ready', 'issued', 'staged', 'pending', 'finalizing', 'complete', 'abandoning', 'withdrawn', 'closed'] as const
type Status = typeof statuses[number]
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
export interface OfficialAttempt {
  readonly attemptId: string
  readonly physicsVersion: string
  readonly status: Status
  readonly roundTimesMs: readonly number[]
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

export function activeOfficialCupAttempt(attempt: OfficialAttempt | null): attempt is OfficialAttempt {
  return attempt !== null && !['complete', 'abandoning', 'withdrawn', 'closed'].includes(attempt.status)
}

export function decodeOfficialAttempt(value: unknown, configuration: WeeklyCupConfiguration): OfficialAttempt | null {
  if (!object(value) || value.protocol !== 1) throw new Error('Invalid verified Cup response.')
  if (value.attempt === null) return null
  const row = value.attempt
  const cup = configuration.snapshot
  if (!object(row) || row.week !== cup.week || row.revision !== configuration.revision ||
      !uuid(row.attemptId) || !isDigest(row.physicsVersion) || !isStatus(row.status) ||
      row.roundCount !== cup.trackIds.length || !validTimes(row.roundTimesMs, cup.trackIds.length) ||
      !validAllowance(row.remainingSessions, LEGACY_CUP_SESSION_LIMIT) || !validRestartAllowance(row)) throw new Error('Invalid verified Cup attempt.')
  const playerTuning = decodeCupPlayerTuning(row.playerTuning)
  if (cupAllowsTuning(cup) ? playerTuning?.revision !== TUNED_CUP_TUNING_REVISION : Object.hasOwn(row, 'playerTuning'))
    throw new Error('Invalid verified Cup build.')
  return { ...(playerTuning ? { playerTuning } : {}), attemptId: row.attemptId, physicsVersion: row.physicsVersion, status: row.status,
    roundTimesMs: row.roundTimesMs, remainingStarts: row.remainingStarts, remainingRestarts: row.remainingRestarts,
    roundRestartRequired: row.roundRestartRequired, session: row.session }
}

type OfficialSubmission = { readonly attempt: OfficialAttempt } & (
  { readonly status: 'pending' | 'cancelled' | 'rejected' } |
  { readonly status: 'verified'; readonly timeMs: number }
)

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
    case 'verified': {
      const index = cup.roundIndex
      const timeMs = attempt.roundTimesMs[index]
      if (timeMs === undefined || submission.timeMs !== timeMs)
        throw new Error('Verified Cup submission time differs from the attempt.')
      return { attempt, status: 'verified' as const, timeMs }
    }
    default: throw new Error('Invalid verified Cup submission status.')
  }
}

export async function officialRoundTicket(attempt: OfficialAttempt, configuration: WeeklyCupConfiguration,
  track: Track, contentDigest: string): Promise<RankedRaceSession> {
  const round = attempt.roundTimesMs.length
  const expectedTrack = await personalHash(JSON.stringify(['weekly-cup-course', track.id]))
  const value = attempt.session
  if (!object(value) || !uuid(value.sessionId) || value.trackId !== expectedTrack || value.revision !== contentDigest ||
      value.physicsVersion !== attempt.physicsVersion || typeof value.issuedAt !== 'number' || !Number.isSafeInteger(value.issuedAt) ||
      typeof value.expiresAt !== 'number' || value.expiresAt !== value.issuedAt + 900_000)
    throw new Error('Invalid verified Cup session.')
  const setup = decodeReplaySetup(value.setup)
  const cup = configuration.snapshot
  const settings = cupRoundRaceSettings(cup.roundSettings, round, track.lighting)
  if (!setup?.cup || setup.car !== cup.car || setup.laps !== settings.laps || setup.cup.attemptId !== attempt.attemptId ||
      setup.cup.revision !== configuration.revision || setup.cup.roundIndex !== round ||
      setup.cup.lighting !== settings.lighting || setup.cup.weather !== settings.weather ||
      !sameCupPlayerTuning(setup.playerTuning, attempt.playerTuning))
    throw new Error('Verified Cup ticket differs from the frozen course.')
  return { sessionId: value.sessionId, trackId: expectedTrack, revision: contentDigest, physicsVersion: attempt.physicsVersion,
    issuedAt: value.issuedAt, expiresAt: value.expiresAt, setup }
}


/** Only the server-selected replay may be rendered. Its frames never enter
 * the control tape or physics engine. Keep one projection pinned per run. */
export function decodeOfficialRival(value: unknown, configuration: WeeklyCupConfiguration, ticket: RankedRaceSession,
  rival: VerifiedCupRival, projection?: string) {
  if (!object(value) || value.rival !== rival.kind || !Object.hasOwn(value, 'leader'))
    throw new Error('Invalid verified Cup rival response.')
  if (value.leader === null) return null
  const leader = value.leader
  const index = ticket.setup.cup?.roundIndex
  if (!object(leader) || index === undefined || leader.roundIndex !== index ||
      leader.trackId !== configuration.snapshot.trackIds[index] || leader.revision !== configuration.revision ||
      !isDigest(leader.projectionId) || (projection !== undefined && leader.projectionId !== projection) ||
      !validCupName(leader.name) || typeof leader.content !== 'string' || new TextEncoder().encode(leader.content).byteLength > 1_000_000)
    throw new Error('Verified Cup rival changed or is invalid.')
  return { run: decodeRivalFrames(leader.content, ticket), name: leader.name, projectionId: leader.projectionId }
}

function decodeRivalFrames(raw: string, ticket: RankedRaceSession) {
  const content: unknown = JSON.parse(raw)
  if (!object(content) || content.version !== 1 || !isDigest(content.leaderboardId) || content.car !== ticket.setup.car)
    throw new Error('Invalid verified Cup rival replay.')
  const run = decodeCreatorGhostChallenge({ ...content, laps: ticket.setup.laps })
  if (!run || run.time > 300) throw new Error('Invalid verified Cup rival frames.')
  return run
}
