import { isCarId, type CarId } from '../../../../src/domain/carId.js'
import { createDriftBuild, type DriftBuild } from '../../../../src/domain/race/driftBuild.js'
import { decodeDriftPublicationProof, type DriftPublicationLayout, type DriftPublicationProof } from '../../../../src/domain/race/driftPublicationProof.js'
import { MAX_REPLAY_BYTES } from '../../../../src/domain/race/replayContract.js'
import { HttpError } from '../http/httpError.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { digest, MAX_TRACK_CHARS } from '../tracks/trackBackup.js'

const ENVELOPE_CHARS = 1024
const COMMAND_FIELDS = 3
const LAYOUT_FIELDS = 4
const POINT_FIELDS = 2
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export const DRIFT_START_BODY_CHARS = MAX_TRACK_CHARS + ENVELOPE_CHARS
export const DRIFT_FINISH_BODY_CHARS = DRIFT_START_BODY_CHARS + MAX_REPLAY_BYTES

export interface DriverDriftStart {
  readonly layout: DriftPublicationLayout
  readonly car: CarId
  readonly build: DriftBuild
}

export interface DriverDriftFinish {
  readonly raceId: string
  readonly layout: DriftPublicationLayout
  readonly proof: DriftPublicationProof
  readonly setup: string
  readonly fingerprint: string
}

export interface DriverDriftResult {
  readonly mastery?: import('../../../../src/domain/progression/driftMastery.js').DriftMastery
  readonly raceId: string
  readonly course: string
  readonly car: CarId
  readonly score: number
  readonly stars: number
  readonly newStars: number
  readonly xp: number
}

export interface DriverDriftTicket {
  readonly raceId: string
  readonly course: string
  readonly setup: string
  readonly issuedAt: number
  readonly expiresAt: number
}

export interface DriverDriftReceipt {
  readonly fingerprint: string
  readonly result: DriverDriftResult
}

export interface DriverDriftSession {
  readonly active?: DriverDriftTicket
  readonly receipts: readonly DriverDriftReceipt[]
}

function hasFieldCount(value: unknown, fields: number): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === fields
}

function readPoint(value: unknown) {
  if (!hasFieldCount(value, POINT_FIELDS) || typeof value.x !== 'number' || typeof value.y !== 'number' ||
    !Number.isFinite(value.x) || !Number.isFinite(value.y)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Drift coordinates.')
  return { x: value.x, y: value.y }
}

function readLayout(value: unknown): DriftPublicationLayout {
  if (!hasFieldCount(value, LAYOUT_FIELDS)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Drift layout.')
  const { routeKind, laps, seconds, points } = value
  if ((routeKind !== 'circuit' && routeKind !== 'point-to-point') ||
    typeof laps !== 'number' || !Number.isSafeInteger(laps) || typeof seconds !== 'number' ||
    !Number.isSafeInteger(seconds) || !Array.isArray(points)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Drift layout.')
  return { routeKind, laps, seconds, points: points.map(readPoint) }
}

function readBuild(value: unknown): DriftBuild {
  try { return createDriftBuild(value) } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Drift build.')
    throw error
  }
}

export function driftSetupFingerprint({ layout, car, build }: DriverDriftStart): string {
  return digest(JSON.stringify({ layout, car, build }))
}

export function decodeDriverDriftStart(body: Record<string, unknown>): DriverDriftStart {
  if (!hasFieldCount(body, COMMAND_FIELDS) || !isCarId(body.car)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Drift start.')
  return { layout: readLayout(body.layout), car: body.car, build: readBuild(body.build) }
}

export function decodeDriverDriftFinish(body: Record<string, unknown>): DriverDriftFinish {
  const { raceId } = body
  if (!hasFieldCount(body, COMMAND_FIELDS) || typeof raceId !== 'string' || !UUID_V4.test(raceId))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Drift finish.')
  const layout = readLayout(body.layout)
  const proof = decodeDriftPublicationProof(body.proof)
  if (!proof) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Drift controls.')
  const encoded = JSON.stringify(proof)
  if (encoded.length > MAX_REPLAY_BYTES) throw new HttpError(HTTP_STATUS.contentTooLarge, 'Drift proof too large.')
  const setup = driftSetupFingerprint({ layout, car: proof.car, build: proof.build })
  return { raceId, layout, proof, setup, fingerprint: digest(JSON.stringify([setup, encoded])) }
}
