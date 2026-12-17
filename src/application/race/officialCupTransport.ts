import { isDigest, object, personalHash } from '@/application/progression/cloudProgressWire'
import { decodeReplaySetup } from '@/domain/race/replayContract'
import { cupRoundRaceSettings } from '@/domain/race/cupRoundSettings'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import type { RankedRaceSession } from '@/application/progression/rankedRaceTransport'
import type { Track } from '@/domain/model'

const statuses = ['ready', 'issued', 'staged', 'pending', 'finalizing', 'complete', 'abandoning', 'withdrawn', 'closed'] as const
type Status = typeof statuses[number]
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
export interface OfficialAttempt {
  readonly attemptId: string
  readonly physicsVersion: string
  readonly status: Status
  readonly roundTimesMs: readonly number[]
  readonly remainingSessions: number
  readonly session: unknown
}

function isStatus(value: unknown): value is Status {
  return statuses.some(status => status === value)
}

function validTimes(value: unknown, count: number): value is number[] {
  return Array.isArray(value) && value.length <= count && value.every(time => Number.isSafeInteger(time) && time > 0 && time <= 300_000)
}

export function decodeOfficialAttempt(value: unknown, configuration: WeeklyCupConfiguration): OfficialAttempt | null {
  if (!object(value) || value.protocol !== 1) throw new Error('Invalid verified Cup response.')
  if (value.attempt === null) return null
  const row = value.attempt
  const cup = configuration.snapshot
  if (!object(row) || row.week !== cup.week || row.revision !== configuration.revision ||
      !uuid(row.attemptId) || !isDigest(row.physicsVersion) || !isStatus(row.status) ||
      row.roundCount !== cup.trackIds.length || !validTimes(row.roundTimesMs, cup.trackIds.length) ||
      typeof row.remainingSessions !== 'number' || !Number.isSafeInteger(row.remainingSessions) ||
      row.remainingSessions < 0 || row.remainingSessions > 48) throw new Error('Invalid verified Cup attempt.')
  return { attemptId: row.attemptId, physicsVersion: row.physicsVersion, status: row.status,
    roundTimesMs: row.roundTimesMs, remainingSessions: row.remainingSessions, session: row.session }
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
      setup.cup.lighting !== settings.lighting || setup.cup.weather !== settings.weather)
    throw new Error('Verified Cup ticket differs from the frozen course.')
  return { sessionId: value.sessionId, trackId: expectedTrack, revision: contentDigest, physicsVersion: attempt.physicsVersion,
    issuedAt: value.issuedAt, expiresAt: value.expiresAt, setup }
}
