import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { randomUUID } from 'node:crypto'
import { HttpError } from '../http/http.js'
import { digest, isDigest } from '../tracks/trackBackup.js'
import { decodeControls, MAX_REPLAY_BYTES, REPLAY_VERSION, validSetup, type ReplayControl } from '../verification/replayContract.js'
import type { RaceProofSession } from '../verification/replayVerification.js'
import { RankedProofHttpError } from './rankedProofHttpError.js'

const DAY_MS = 86_400_000
const SESSION_MS = 15 * 60_000
const LEASE_MS = 60_000
export const MAX_RANKED_SESSIONS_PER_DAY = 24
export const MAX_RANKED_ATTEMPTS = 3
export const RACE_LEDGER_CAS_TRIES = 5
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
type CurrentLedger = NonNullable<Awaited<ReturnType<RaceProofLedgerStore['read']>>>
export type ProofClaim = { readonly session: RaceProofSession; readonly receivedAt: number; readonly leaseId: string }
type RankedProof = { readonly sessionId: string; readonly fingerprint: string; readonly controls: readonly ReplayControl[] }
export type PreparedProof = { readonly status: 'complete'; readonly receipt: RaceProofReceipt } | {
  readonly status: 'ready'
  readonly session: RaceProofSession
  readonly claim: (now: number) => Promise<ProofClaim | undefined>
}

function validateOwner(userId: string, now: number): void {
  if (!isPlayerId(userId) || !Number.isSafeInteger(now) || now < 0) throw new Error('Invalid race ledger context.')
}
function validSession(session: RaceProofSession, userId: string): boolean {
  return session.userId === userId && sessionIdPattern.test(session.sessionId) && isDigest(session.trackId) &&
    isDigest(session.revision) && isDigest(session.physicsVersion) && Number.isSafeInteger(session.issuedAt) &&
    session.issuedAt >= 0 && session.expiresAt === session.issuedAt + SESSION_MS && session.setup.cup === undefined && validSetup(session.setup)
}
export function parseRankedProof(sessionId: string, raw: string): RankedProof {
  if (!sessionIdPattern.test(sessionId) || Buffer.byteLength(raw, 'utf8') > MAX_REPLAY_BYTES) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid race proof.')
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid proof.')
    const proof = value as Record<string, unknown>
    if (Object.keys(proof).length !== 3 || proof.version !== REPLAY_VERSION || proof.sessionId !== sessionId) throw new Error('Invalid proof.')
    const { controls } = decodeControls(proof.controls)
    return { sessionId, fingerprint: digest(JSON.stringify([REPLAY_VERSION, sessionId, controls])), controls }
  } catch {
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid race proof.')
  }
}

export function raceProofContention(): RankedProofHttpError {
  return new RankedProofHttpError(HTTP_STATUS.conflict, 'Race session changed; retry.', 'verification-contention')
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

function checkClaim({ session, submission }: Entry, hash: string, receivedAt: number, now: number): RaceProofReceipt | undefined {
  if (submission && submission.fingerprint !== hash) {
    throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Race session is bound to a different proof.', 'proof-mismatch')
  }
  if (submission?.receipt) return submission.receipt
  if (submission?.rejected) throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Race proof was previously rejected.', 'proof-rejected')
  // A claim accepted before expiry can still be recording its receipt.
  if (submission && now < submission.leaseUntil) {
    throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Race verification is already in progress.', 'verification-in-progress')
  }
  if (receivedAt >= session.expiresAt) throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Race session expired.', 'session-expired')
  if (submission && submission.attempts >= MAX_RANKED_ATTEMPTS) {
    throw new RankedProofHttpError(HTTP_STATUS.tooManyRequests, 'Race verification retry limit reached.', 'attempts-exhausted')
  }
  return undefined
}

/** Account-scoped ranked proof persistence.
 * Issuance callers must authorize the exact revision before providing a server-created session.
 * A proof claim is NOT a verified race or permission to publish records. */
export class RaceProofSessions {
  constructor(private readonly store: RaceProofLedgerStore) {}

  private async readCurrent(userId: string, now: number): Promise<CurrentLedger | null> {
    validateOwner(userId, now)
    const current = await this.store.read(userId)
    if (!current) return null
    const { ledger, etag } = current
    validateLedger(ledger, userId)
    // Preserve yesterday for sessions and receipts crossing UTC midnight.
    if (ledger.entries.some(entry => day(entry.session.issuedAt) > day(now))) throw new Error('Race ledger clock moved backwards.')
    const entries = ledger.entries.filter(entry => day(entry.session.issuedAt) >= day(now) - 1)
    return { ledger: { ...ledger, entries }, etag }
  }

  private async change<T>(userId: string, now: number, mutate: (ledger: RaceProofLedger) => { next?: RaceProofLedger; result: T }): Promise<T> {
    for (let attempt = 0; attempt < RACE_LEDGER_CAS_TRIES; attempt++) {
      const current = await this.readCurrent(userId, now)
      const { next, result } = mutate(current?.ledger ?? emptyLedger(userId))
      if (!next || await this.store.write(next, current?.etag)) return result
    }
    throw raceProofContention()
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

  /** Read before reserving a worker. The returned claim can only replace the observed ETag. */
  async prepareClaim(userId: string, proof: RankedProof, receivedAt: number, now: number): Promise<PreparedProof> {
    if (!Number.isSafeInteger(receivedAt) || receivedAt > now) throw new Error('Invalid proof receipt time.')
    const current = await this.readCurrent(userId, now)
    const entry = current?.ledger.entries.find(item => item.session.sessionId === proof.sessionId)
    if (!current || !entry || receivedAt < entry.session.issuedAt) throw new HttpError(HTTP_STATUS.notFound, 'Race session not found.')
    const receipt = checkClaim(entry, proof.fingerprint, receivedAt, now)
    if (receipt) return { status: 'complete', receipt }
    return { status: 'ready', session: entry.session,
      claim: claimTime => this.writeClaim(current, entry, proof.fingerprint, receivedAt, claimTime) }
  }

  private async writeClaim(current: CurrentLedger, entry: Entry, hash: string, receivedAt: number, now: number): Promise<ProofClaim | undefined> {
    if (!Number.isSafeInteger(now) || now < receivedAt) throw new Error('Race ledger clock moved backwards.')
    checkClaim(entry, hash, receivedAt, now)
    const leaseId = randomUUID()
    const previous = entry.submission
    const submission: Submission = { fingerprint: hash, receivedAt: previous?.receivedAt ?? receivedAt,
      leaseId, leaseUntil: now + LEASE_MS, attempts: (previous?.attempts ?? 0) + 1 }
    const next = updateEntry(current.ledger, { ...entry, submission })
    if (!await this.store.write(next, current.etag)) return undefined
    return { session: entry.session, receivedAt: submission.receivedAt, leaseId }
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
