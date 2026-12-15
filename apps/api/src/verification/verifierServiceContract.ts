import { HTTP_STATUS } from '../http/httpStatus.js'
import { isCarId } from '../../../../src/domain/carId.js'
import { HttpError } from '../http/http.js'
import { MAX_REPLAY_BYTES, validSetup, type ReplaySetup } from './replayContract.js'
import type { RaceProofSession } from './replayVerification.js'
import type { ReplayWorkerRequest } from './replayWorker.js'
import { isDigest, MAX_TRACK_BYTES, MAX_TRACK_CHARS } from '../tracks/trackBackup.js'

// JSON string escaping can expand each UTF-16 code unit to six ASCII bytes.
// Reserve bounded space for the trusted session descriptor as well.
export const MAX_VERIFIER_REQUEST_BYTES = 6 * (MAX_TRACK_CHARS + MAX_REPLAY_BYTES) + 4096

function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function decodeSetup(value: unknown): ReplaySetup {
  if (!object(value) || Object.keys(value).length !== 3 || !isCarId(value.car) ||
      typeof value.laps !== 'number' || typeof value.seed !== 'number') {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verifier setup.')
  }
  const setup = { car: value.car, laps: value.laps, seed: value.seed }
  if (!validSetup(setup)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verifier setup.')
  return setup
}

function decodeSession(value: unknown): RaceProofSession {
  if (!object(value) || Object.keys(value).length !== 8 ||
      typeof value.sessionId !== 'string' || !/^[a-f0-9-]{36}$/.test(value.sessionId) ||
      typeof value.userId !== 'string' || !/^[0-9]{1,128}$/.test(value.userId) ||
      !isDigest(value.trackId) || !isDigest(value.revision) || !isDigest(value.physicsVersion) ||
      typeof value.issuedAt !== 'number' || !Number.isSafeInteger(value.issuedAt) || value.issuedAt < 0 ||
      typeof value.expiresAt !== 'number' || !Number.isSafeInteger(value.expiresAt) ||
      value.expiresAt !== value.issuedAt + 900_000) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verifier session.')
  return { sessionId: value.sessionId, userId: value.userId, trackId: value.trackId,
    revision: value.revision, physicsVersion: value.physicsVersion, issuedAt: value.issuedAt,
    expiresAt: value.expiresAt, setup: decodeSetup(value.setup) }
}

/** Only the authenticated API can supply a persisted session. This transport
 * contract is not a public player proof envelope or authorization mechanism. */
export function decodeVerifierRequest(raw: string): ReplayWorkerRequest {
  let value: unknown
  try { value = JSON.parse(raw) } catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verifier JSON.') }
  if (!object(value) || Object.keys(value).length !== 5 ||
      typeof value.userId !== 'string' || typeof value.content !== 'string' ||
      typeof value.raw !== 'string' || typeof value.receivedAt !== 'number' ||
      !Number.isSafeInteger(value.receivedAt)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verifier request.')
  if (value.content.length > MAX_TRACK_CHARS || Buffer.byteLength(value.content, 'utf8') > MAX_TRACK_BYTES ||
      Buffer.byteLength(value.raw, 'utf8') > MAX_REPLAY_BYTES) throw new HttpError(HTTP_STATUS.contentTooLarge, 'Verifier input exceeds size limit.')
  const session = decodeSession(value.session)
  if (session.userId !== value.userId || value.receivedAt < session.issuedAt ||
      value.receivedAt >= session.expiresAt) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verifier session binding.')
  return { session, userId: value.userId, content: value.content, raw: value.raw, receivedAt: value.receivedAt }
}
