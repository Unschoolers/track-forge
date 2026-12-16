import { isCarId, type CarId } from '@/domain/carId'
import { decodeControls, MAX_REPLAY_BYTES, REPLAY_VERSION, validSetup, type ReplayControl, type ReplaySetup } from '@/domain/race/replayContract'

export interface RankedRaceRequest {
  readonly trackId: string
  readonly revision: string
  readonly car: CarId
}
export interface RankedRaceSession {
  readonly sessionId: string
  readonly trackId: string
  readonly revision: string
  readonly physicsVersion: string
  readonly setup: ReplaySetup
  readonly issuedAt: number
  readonly expiresAt: number
}
/** Local-only account fence; never serialize the ticket as a request. */
export interface RankedRaceTicket {
  readonly session: RankedRaceSession
  readonly owner: string
  readonly accountEpoch: number
  readonly scope?: 'owned'
}
export interface RankedRaceReceipt {
  readonly leaderboardId: string
  readonly timeMicros: number
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function digest(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
}
function sessionId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value)
}
export function rankedRequest(value: RankedRaceRequest): RankedRaceRequest {
  if (!digest(value.trackId) || !digest(value.revision) || !isCarId(value.car)) throw new Error('Invalid ranked race setup.')
  return { trackId: value.trackId, revision: value.revision, car: value.car }
}

export function decodeRankedSession(value: unknown, request: RankedRaceRequest): RankedRaceSession {
  if (!object(value) || !sessionId(value.sessionId) || value.trackId !== request.trackId ||
      value.revision !== request.revision || !digest(value.physicsVersion) || !object(value.setup) ||
      Object.hasOwn(value.setup, 'cup') || value.setup.car !== request.car || value.setup.laps !== 1 || typeof value.setup.seed !== 'number' ||
      typeof value.issuedAt !== 'number' || !Number.isSafeInteger(value.issuedAt) || value.issuedAt < 0 ||
      typeof value.expiresAt !== 'number' || !Number.isSafeInteger(value.expiresAt) || value.expiresAt !== value.issuedAt + 900_000) {
    throw new Error('Invalid ranked race session.')
  }
  const setup: ReplaySetup = { car: request.car, laps: 1, seed: value.setup.seed }
  if (!validSetup(setup)) throw new Error('Invalid ranked race setup.')
  return { sessionId: value.sessionId, trackId: request.trackId, revision: request.revision,
    physicsVersion: value.physicsVersion, setup, issuedAt: value.issuedAt, expiresAt: value.expiresAt }
}
export function encodeRankedProof(session: RankedRaceSession, controls: readonly ReplayControl[]): string {
  if (!sessionId(session.sessionId)) throw new Error('Invalid race session.')
  const normalized = decodeControls(controls)
  const raw = JSON.stringify({ version: REPLAY_VERSION, sessionId: session.sessionId, controls: normalized.controls })
  // The validated protocol is ASCII JSON; string length equals UTF-8 length.
  if (raw.length > MAX_REPLAY_BYTES) throw new Error('Race proof exceeds size limit.')
  return raw
}
export function decodeRankedReceipt(value: unknown): RankedRaceReceipt {
  if (!object(value) || !digest(value.leaderboardId) || typeof value.timeMicros !== 'number' ||
      !Number.isSafeInteger(value.timeMicros) || value.timeMicros <= 0 || value.timeMicros > 300_000_000) {
    throw new Error('Invalid ranked race receipt.')
  }
  return { leaderboardId: value.leaderboardId, timeMicros: value.timeMicros }
}
