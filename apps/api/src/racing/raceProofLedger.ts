import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { randomUUID } from 'node:crypto'
import { HttpError } from '../http/http.js'
import { digest, isDigest } from '../tracks/trackBackup.js'
import { decodeControls, MAX_REPLAY_BYTES, REPLAY_VERSION, validSetup } from '../verification/replayContract.js'
import type { RaceProofSession } from '../verification/replayVerification.js'
import { RankedProofHttpError } from './rankedProofHttpError.js'

const DAY_MS = 86_400_000
const SESSION_MS = 15 * 60_000
const LEASE_MS = 60_000
export const MAX_RANKED_SESSIONS_PER_DAY = 24
export const MAX_RANKED_ATTEMPTS = 3
export const RACE_LEDGER_ID = 'ranked-race-ledger-v1'
const sessionIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/

export interface RaceProofReceipt {
  readonly leaderboardId: string
  readonly timeMicros: number
}
type Submission = {
  readonly fingerprint: string
  readonly receivedAt: number
  readonly leaseId: string
  readonly leaseUntil: number
  readonly attempts: number
  readonly receipt?: RaceProofReceipt
  readonly rejected?: true
}
type Entry = { readonly session: RaceProofSession; readonly submission?: Submission }
export interface RaceProofLedger {
  readonly id: typeof RACE_LEDGER_ID
  readonly kind: 'ranked-race-ledger'
  readonly userId: string
  readonly entries: readonly Entry[]
}
export interface RaceProofLedgerStore {
  read(userId: string): Promise<{ ledger: RaceProofLedger; etag: string } | null>
  write(ledger: RaceProofLedger, etag?: string): Promise<boolean>
}
type Claim = { readonly status: 'verify'; readonly session: RaceProofSession; readonly receivedAt: number; readonly leaseId: string }
  | { readonly status: 'complete'; readonly receipt: RaceProofReceipt }

function validateOwner(userId: string, now: number): void {
  if (!isPlayerId(userId) || !Number.isSafeInteger(now) || now < 0) throw new Error('Invalid race ledger context.')
}
function validSession(session: RaceProofSession, userId: string): boolean {
  return session.userId === userId && sessionIdPattern.test(session.sessionId) && isDigest(session.trackId) &&
    isDigest(session.revision) && isDigest(session.physicsVersion) && Number.isSafeInteger(session.issuedAt) &&
    session.issuedAt >= 0 && session.expiresAt === session.issuedAt + SESSION_MS && session.setup.cup === undefined && validSetup(session.setup)
}
function fingerprint(sessionId: string, raw: string): string {
  if (!sessionIdPattern.test(sessionId) || Buffer.byteLength(raw, 'utf8') > MAX_REPLAY_BYTES) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid race proof.')
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid proof.')
    const proof = value as Record<string, unknown>
    if (Object.keys(proof).length !== 3 || proof.version !== REPLAY_VERSION || proof.sessionId !== sessionId) throw new Error('Invalid proof.')
    return digest(JSON.stringify([REPLAY_VERSION, sessionId, decodeControls(proof.controls).controls]))
  } catch {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid race proof.')
  }
}
function day(time: number): number { return Math.floor(time / DAY_MS) }
function emptyLedger(userId: string): RaceProofLedger {
  return { id: RACE_LEDGER_ID, kind: 'ranked-race-ledger', userId, entries: [] }
}
function validReceipt(receipt: RaceProofReceipt): boolean {
  return isDigest(receipt.leaderboardId) && Number.isSafeInteger(receipt.timeMicros) &&
    receipt.timeMicros > 0 && receipt.timeMicros <= 300_000_000
}
function validSubmission(submission: Submission, session: RaceProofSession): boolean {
  return isDigest(submission.fingerprint) && sessionIdPattern.test(submission.leaseId) &&
    Number.isSafeInteger(submission.receivedAt) && submission.receivedAt >= session.issuedAt &&
    submission.receivedAt < session.expiresAt && Number.isSafeInteger(submission.leaseUntil) &&
    submission.leaseUntil >= submission.receivedAt && Number.isInteger(submission.attempts) &&
    submission.attempts >= 1 && submission.attempts <= MAX_RANKED_ATTEMPTS &&
    (!submission.receipt || (validReceipt(submission.receipt) && !submission.rejected))
}
function validateLedger(ledger: RaceProofLedger, userId: string): void {
  if (ledger.id !== RACE_LEDGER_ID || ledger.kind !== 'ranked-race-ledger' || ledger.userId !== userId ||
      !Array.isArray(ledger.entries) || ledger.entries.length > MAX_RANKED_SESSIONS_PER_DAY * 2) throw new Error('Invalid race ledger.')
  const ids = new Set<string>()
  for (const entry of ledger.entries) {
    if (!validSession(entry.session, userId) || ids.has(entry.session.sessionId) ||
        (entry.submission && !validSubmission(entry.submission, entry.session))) throw new Error('Invalid race ledger entry.')
    ids.add(entry.session.sessionId)
  }
}
function updateEntry(ledger: RaceProofLedger, entry: Entry): RaceProofLedger {
  return { ...ledger, entries: ledger.entries.map(old => old.session.sessionId === entry.session.sessionId ? entry : old) }
}

function checkClaim({ session, submission }: Entry, hash: string, now: number): RaceProofReceipt | undefined {
  if (submission && submission.fingerprint !== hash) {
    throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Race session is bound to a different proof.', 'proof-mismatch')
  }
  if (submission?.receipt) return submission.receipt
  if (submission?.rejected) throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Race proof was previously rejected.', 'proof-rejected')
  if (now >= session.expiresAt) throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Race session expired.', 'session-expired')
  if (!submission) return undefined
  if (now < submission.leaseUntil) {
    throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Race verification is already in progress.', 'verification-in-progress')
  }
  if (submission.attempts >= MAX_RANKED_ATTEMPTS) {
    throw new RankedProofHttpError(HTTP_STATUS.tooManyRequests, 'Race verification retry limit reached.', 'attempts-exhausted')
  }
  return undefined
}

/** Internal persistence boundary. No public route invokes this service yet.
 * Issuance callers must authorize the exact revision before providing a server-created session.
 * A proof claim is NOT a verified race or permission to publish records. */
export class RaceProofSessions {
  constructor(private readonly store: RaceProofLedgerStore) {}
  private async change<T>(userId: string, now: number, mutate: (ledger: RaceProofLedger) => { next?: RaceProofLedger; result: T }): Promise<T> {
    validateOwner(userId, now)
    for (let attempt = 0; attempt < 5; attempt++) {
      const current = await this.store.read(userId)
      const ledger = current?.ledger ?? emptyLedger(userId)
      validateLedger(ledger, userId)
      // Preserve yesterday for sessions/receipts crossing UTC midnight. Fail
      // closed on a clock rollback instead of resetting an account's quota.
      if (ledger.entries.some(entry => day(entry.session.issuedAt) > day(now))) throw new Error('Race ledger clock moved backwards.')
      const retained = { ...ledger, entries: ledger.entries.filter(entry => day(entry.session.issuedAt) >= day(now) - 1) }
      const { next, result } = mutate(retained)
      if (!next || await this.store.write(next, current?.etag)) return result
    }
    throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Race session changed; retry.', 'verification-contention')
  }

  async issue(session: RaceProofSession, now: number): Promise<void> {
    if (!validSession(session, session.userId) || session.issuedAt !== now) throw new Error('Invalid issued race session.')
    await this.change(session.userId, now, ledger => {
      const existing = ledger.entries.find(entry => entry.session.sessionId === session.sessionId)
      if (existing) {
        if (JSON.stringify(existing.session) !== JSON.stringify(session)) throw new HttpError(HTTP_STATUS.conflict, 'Race session identity changed.')
        return { result: undefined }
      }
      if (ledger.entries.filter(entry => day(entry.session.issuedAt) === day(now)).length >= MAX_RANKED_SESSIONS_PER_DAY) {
        throw new HttpError(HTTP_STATUS.tooManyRequests, 'Daily ranked race limit reached.')
      }
      return { next: { ...ledger, entries: [...ledger.entries, { session }] }, result: undefined }
    })
  }

  async claim(userId: string, sessionId: string, raw: string, now: number): Promise<Claim> {
    const hash = fingerprint(sessionId, raw)
    const leaseId = randomUUID()
    return this.change<Claim>(userId, now, ledger => {
      const entry = ledger.entries.find(item => item.session.sessionId === sessionId)
      if (!entry || now < entry.session.issuedAt) throw new HttpError(HTTP_STATUS.notFound, 'Race session not found.')
      const receipt = checkClaim(entry, hash, now)
      if (receipt) return { result: { status: 'complete', receipt } }
      const previous = entry.submission
      const submission: Submission = { fingerprint: hash, receivedAt: previous?.receivedAt ?? now,
        leaseId, leaseUntil: now + LEASE_MS, attempts: (previous?.attempts ?? 0) + 1 }
      return { next: updateEntry(ledger, { ...entry, submission }),
        result: { status: 'verify', session: entry.session, receivedAt: submission.receivedAt, leaseId } }
    })
  }

  async requireActive(userId: string, sessionId: string, leaseId: string, now: number): Promise<void> {
    await this.change(userId, now, ledger => {
      const submission = ledger.entries.find(entry => entry.session.sessionId === sessionId)?.submission
      if (!submission || submission.leaseId !== leaseId || submission.receipt || submission.rejected ||
          now < submission.receivedAt || now >= submission.leaseUntil) {
        throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Race verification claim is no longer active.', 'verification-contention')
      }
      return { result: undefined }
    })
  }

  /** Called only by the trusted worker after a verified record commit, or a
   * definitive proof rejection. A stale worker cannot finalize a newer claim. */
  async finish(userId: string, sessionId: string, leaseId: string, now: number,
    outcome: RaceProofReceipt | 'rejected'): Promise<void> {
    if (outcome !== 'rejected' && !validReceipt(outcome)) throw new Error('Invalid race receipt.')
    await this.change(userId, now, ledger => {
      const entry = ledger.entries.find(item => item.session.sessionId === sessionId)
      const submission = entry?.submission
      if (!entry || !submission || submission.leaseId !== leaseId) {
        throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Race verification claim changed.', 'verification-contention')
      }
      if (submission.receipt || submission.rejected) {
        if (submission.rejected ? outcome === 'rejected' : JSON.stringify(submission.receipt) === JSON.stringify(outcome)) return { result: undefined }
        throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Race receipt changed.', submission.rejected ? 'proof-rejected' : 'verification-contention')
      }
      if (now >= submission.leaseUntil) {
        throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Race verification claim expired.', 'verification-contention')
      }
      const next = { ...submission, ...(outcome === 'rejected' ? { rejected: true as const } : { receipt: outcome }) }
      return { next: updateEntry(ledger, { ...entry, submission: next }), result: undefined }
    })
  }
}
