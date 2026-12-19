import { isPlayerId } from '../progression/playerIdentity.js'
import { isWeeklyCupId } from './cupLeaderboard.js'

export interface CupProofReservation {
  readonly userId: string
  readonly jobId: string
  readonly revision: string
  readonly fingerprint: string
  readonly receivedAt: number
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const digestPattern = /^[a-f0-9]{64}$/
function digest(value: unknown): value is string {
  return typeof value === 'string' && digestPattern.test(value)
}

export function decodeCupProofReservation(value: unknown): CupProofReservation | undefined {
  if (!object(value) || !isPlayerId(value.userId) ||
      !digest(value.jobId) || !digest(value.revision) || !digest(value.fingerprint) ||
      typeof value.receivedAt !== 'number' || !Number.isSafeInteger(value.receivedAt) || value.receivedAt <= 0) return
  return { userId: value.userId, jobId: value.jobId, revision: value.revision,
    fingerprint: value.fingerprint, receivedAt: value.receivedAt }
}

export function sameCupProofReservation(left: CupProofReservation, right: CupProofReservation): boolean {
  return left.userId === right.userId && left.jobId === right.jobId && left.revision === right.revision &&
    left.fingerprint === right.fingerprint && left.receivedAt === right.receivedAt
}

/** Exact effective deadline for one immutable event; not a calendar rewrite. */
export interface CupClosingIdentity {
  readonly week: number
  readonly revision: string
  readonly endsAt: number
}

export function decodeCupClosingIdentity(value: unknown): CupClosingIdentity | undefined {
  if (!object(value) || !isWeeklyCupId(value.week) || !digest(value.revision) ||
      typeof value.endsAt !== 'number' || !Number.isSafeInteger(value.endsAt) || value.endsAt <= 0) return
  return { week: value.week, revision: value.revision, endsAt: value.endsAt }
}

export function sameCupClosingIdentity(left: CupClosingIdentity, right: CupClosingIdentity): boolean {
  return left.week === right.week && left.revision === right.revision && left.endsAt === right.endsAt
}
