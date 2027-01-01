import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import type { RankedRecord, VerifiedGhostCertificate } from './rankedRecordTypes.js'
import { HttpError } from '../http/http.js'
import { RankedProofHttpError } from './rankedProofHttpError.js'
import { digest, isDigest, type GhostContentStore, type TrackRevisionReader } from '../tracks/trackBackup.js'
import { leaderboardIdentity, type RankedCategory } from './rankedIdentity.js'
import { verifyGhostCertificate, type VerifiedGhostSigner } from '../verification/verifiedGhostCertificate.js'
import type { KeyObject } from 'node:crypto'

export const MAX_GHOST_BYTES = 1_000_000
const MAX_GHOST_FRAMES = 3000
const MAX_RACE_SECONDS = 3600
const MAX_COORDINATE = 10_000_000

export interface VerifiedGhostFrame {
  readonly t: number
  readonly x: number
  readonly y: number
  readonly angle: number
  readonly z: number
  readonly structureRunId: string | null
  readonly cut?: boolean
}

/** Produced ONLY by an independent server-side verifier, not an HTTP DTO.
 * Frame/time validation below protects storage, not competitive integrity. */
export interface VerifiedRace {
  readonly sessionId: string
  readonly userId: string
  readonly category: RankedCategory
  readonly finishedAt: number
  readonly timeMicros: number
  readonly frames: readonly VerifiedGhostFrame[]
}

export type { RankedRecord } from './rankedRecordTypes.js'
export type StoredRecord = RankedRecord & { readonly _etag: string }
export interface RankedRecordStore {
  read(leaderboardId: string, id: string): Promise<StoredRecord | null>
  create(record: RankedRecord): Promise<boolean>
  replace(record: RankedRecord, etag: string): Promise<boolean>
  top(leaderboardId: string, userId: string, trackId: string, revision: string): Promise<readonly RankedRecord[]>
}

function recordId(userId: string): string { return digest(JSON.stringify(['player', userId])) }
function ghostKey(record: RankedRecord): string {
  return `${digest(JSON.stringify([record.leaderboardId, record.id]))}/${record.ghostDigest}.json`
}

/** Whitelist fields; never persist arbitrary client payload properties. */
export function describeVerifiedRace(race: VerifiedRace, now: number): { record: RankedRecord; content: string } {
  const leaderboardId = leaderboardIdentity(race.category)
  if (!isPlayerId(race.userId) || !/^[A-Za-z0-9_-]{16,128}$/.test(race.sessionId) ||
      !Number.isSafeInteger(race.finishedAt) || race.finishedAt < 0 || race.finishedAt > now ||
      !Number.isSafeInteger(race.timeMicros) || race.timeMicros < 1 || race.timeMicros > MAX_RACE_SECONDS * 1_000_000 ||
      !Array.isArray(race.frames) || race.frames.length < 2 || race.frames.length > MAX_GHOST_FRAMES) {
    throw new Error('Invalid verified race result.')
  }
  const time = race.timeMicros / 1_000_000
  let previous = -1
  const frames = race.frames.map(frame => {
    if (!frame || ![frame.t, frame.x, frame.y, frame.z, frame.angle].every(Number.isFinite) ||
        frame.t < 0 || frame.t <= previous || frame.t > time + 0.000001 ||
        [frame.x, frame.y, frame.z, frame.angle].some(value => Math.abs(value) > MAX_COORDINATE) ||
        (frame.structureRunId !== null && (typeof frame.structureRunId !== 'string' || frame.structureRunId.length > 128)) ||
        (frame.cut !== undefined && typeof frame.cut !== 'boolean')) throw new Error('Invalid verified ghost frame.')
    previous = frame.t
    return { t: frame.t, x: frame.x, y: frame.y, z: frame.z, angle: frame.angle,
      structureRunId: frame.structureRunId, ...(frame.cut ? { cut: true } : {}) }
  })
  if (frames[0]?.t !== 0 || Math.abs(previous - time) > 0.000001) throw new Error('Verified ghost must span the full race.')
  const category: RankedCategory = {
    trackId: race.category.trackId, revision: race.category.revision, physicsVersion: race.category.physicsVersion,
    car: race.category.car, difficulty: race.category.difficulty, mode: race.category.mode, routeKind: race.category.routeKind,
    direction: race.category.direction, laps: race.category.laps, build: race.category.build,
  }
  const content = JSON.stringify({ version: 1, leaderboardId, car: category.car, time, frames })
  const bytes = Buffer.byteLength(content, 'utf8')
  if (bytes > MAX_GHOST_BYTES) throw new Error('Verified ghost exceeds storage limit.')
  return { content, record: { id: recordId(race.userId), leaderboardId, kind: 'verified-best', userId: race.userId,
    category, sessionId: race.sessionId, finishedAt: race.finishedAt, timeMicros: race.timeMicros,
    ghostDigest: digest(content), ghostBytes: bytes } }
}

export async function requireOwnedRevision(tracks: TrackRevisionReader, userId: string, trackId: string, revision: string) {
  if (!isDigest(trackId) || !isDigest(revision)) throw new HttpError(HTTP_STATUS.notFound, 'Track revision not found.')
  const row = await tracks.read(trackId, revision)
  if (row?.kind !== 'private-track-revision' || row.userId !== userId ||
      row.trackId !== trackId || row.id !== revision || row.revision !== revision) throw new HttpError(HTTP_STATUS.notFound, 'Track revision not found.')
}

function requireRecord(record: RankedRecord, leaderboardId: string, trackId: string, revision: string): void {
  if (record.kind !== 'verified-best' || record.leaderboardId !== leaderboardId ||
      record.id !== recordId(record.userId) || record.category.trackId !== trackId ||
      record.category.revision !== revision || leaderboardIdentity(record.category) !== leaderboardId ||
      !Number.isSafeInteger(record.timeMicros) || record.timeMicros < 1 || record.timeMicros > MAX_RACE_SECONDS * 1_000_000 ||
      !isDigest(record.ghostDigest) || !Number.isSafeInteger(record.ghostBytes) ||
      record.ghostBytes < 1 || record.ghostBytes > MAX_GHOST_BYTES) throw new Error('Invalid stored ranked record.')
}

function publicRecord(record: RankedRecord, viewer: string) {
  return { player: digest(JSON.stringify([record.leaderboardId, record.id])), mine: record.userId === viewer,
    time: record.timeMicros / 1_000_000, finishedAt: record.finishedAt, category: record.category }
}

export class RankedRecords {
  constructor(private readonly tracks: TrackRevisionReader, private readonly records: RankedRecordStore,
    private readonly ghosts: GhostContentStore) {}

  /** Private-track preview: only the track owner can submit a verified result.
   * Shared competition requires a separate published-revision authorization policy. */
  async commit(race: VerifiedRace, now: number) {
    return this.commitAuthorized(race, now, () => requireOwnedRevision(this.tracks, race.userId, race.category.trackId, race.category.revision))
  }

  /** Owned-track proof, using the same signed best storage and validation as
   * public competition. Account deletion is rechecked by the supplied fence. */
  async commitOwnedVerified(race: VerifiedRace & { readonly proofHash: string }, now: number,
    fence: () => Promise<void>, signer: VerifiedGhostSigner) {
    return this.commitPublic(race, now, async () => {
      await fence()
      await requireOwnedRevision(this.tracks, race.userId, race.category.trackId, race.category.revision)
    }, signer)
  }

  /** Internal only. Public authorization must recheck the exact published
   * revision, account deletion and moderation at each commit attempt. */
  async commitPublic(race: VerifiedRace & { readonly proofHash: string }, now: number,
    authorize: () => Promise<void>, signer: VerifiedGhostSigner) {
    if (race.category.mode !== 'time-trial' || race.category.difficulty !== 'normal' ||
        race.category.build !== 'stock' || race.category.laps > 5) throw new HttpError(HTTP_STATUS.badRequest, 'Unsupported public ranked category.')
    return this.commitAuthorized(race, now, authorize, record => signer.certify(record, race.proofHash))
  }

  private async commitAuthorized(race: VerifiedRace, now: number, authorize: () => Promise<void>,
    certify?: (record: RankedRecord) => VerifiedGhostCertificate) {
    const described = describeVerifiedRace(race, now)
    const { content } = described
    const record = certify ? { ...described.record, certificate: certify(described.record) } : described.record
    for (let attempt = 0; attempt < 5; attempt++) {
      await authorize()
      const previous = await this.records.read(record.leaderboardId, record.id)
      if (previous) this.requirePreviousRecord(previous, record, race.userId)
      if (previous?.sessionId === record.sessionId) {
        const replayed = await this.replayCommittedSession(previous, record, content, authorize)
        if (replayed) return replayed
        continue
      }
      if (previous && previous.timeMicros <= record.timeMicros) return { improved: false, best: publicRecord(previous, race.userId) }
      // Persist content first, then atomically publish the best pointer with ETag CAS.
      // A failed compare-and-swap can leave an orphan, not a dangling best pointer.
      await this.ghosts.createOnly(ghostKey(record), content)
      await authorize()
      const won = await this.publishBest(record, previous)
      if (won) return { improved: true, best: publicRecord(record, race.userId) }
    }
    throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Ranked record changed; retry the same verified race.', 'verification-contention')
  }

  private publishBest(record: RankedRecord, previous: StoredRecord | null) {
    return previous ? this.records.replace(record, previous._etag) : this.records.create(record)
  }

  private requirePreviousRecord(previous: StoredRecord, record: RankedRecord, userId: string): void {
    requireRecord(previous, record.leaderboardId, record.category.trackId, record.category.revision)
    if (previous.userId !== userId) throw new Error('Ranked account mismatch.')
  }

  /** Replays repair missing content or upgrade an identical pre-certificate record.
   * Undefined means a competing CAS won; the caller must reauthorize and retry. */
  private async replayCommittedSession(previous: StoredRecord, record: RankedRecord, content: string,
    authorize: () => Promise<void>) {
    if (previous.timeMicros !== record.timeMicros || previous.ghostDigest !== record.ghostDigest ||
        previous.finishedAt !== record.finishedAt ||
        (previous.certificate && record.certificate && previous.certificate.proofHash !== record.certificate.proofHash)) {
      throw new RankedProofHttpError(HTTP_STATUS.conflict, 'Verified race session reused with different facts.', 'proof-mismatch')
    }
    if (record.certificate && !previous.certificate) {
      await this.ghosts.createOnly(ghostKey(record), content)
      await authorize()
      if (await this.records.replace(record, previous._etag)) return { improved: false, best: publicRecord(record, record.userId) }
      return undefined
    }
    // Retry can repair a missing ghost document; createOnly never replaces existing content.
    await this.ghosts.createOnly(ghostKey(previous), content)
    return { improved: false, best: publicRecord(previous, record.userId) }
  }

  async leaderboard(userId: string, trackId: string, revision: string, leaderboardId: string) {
    if (!isDigest(leaderboardId)) throw new HttpError(HTTP_STATUS.notFound, 'Leaderboard not found.')
    await requireOwnedRevision(this.tracks, userId, trackId, revision)
    const rows = await this.records.top(leaderboardId, userId, trackId, revision)
    // Private track ownership is not public sharing permission.
    for (const row of rows) {
      requireRecord(row, leaderboardId, trackId, revision)
      if (row.userId !== userId) throw new Error('Unexpected private leaderboard participant.')
    }
    return rows.map(row => publicRecord(row, userId))
  }

  /** The current certified best, never an unsigned local ghost or an arbitrary
   * client-provided frame sequence. Callers must also enforce their own purpose
   * (publication, challenge or other authorization) at the point of use. */
  async certifiedGhost(userId: string, trackId: string, revision: string, leaderboardId: string, trustedKey: KeyObject) {
    const { record, content } = await this.ownedGhost(userId, trackId, revision, leaderboardId)
    if (!verifyGhostCertificate(record, content, trustedKey)) throw new HttpError(HTTP_STATUS.conflict, 'A server-verified ghost is required.')
    return { record, content }
  }

  async ghost(userId: string, trackId: string, revision: string, leaderboardId: string): Promise<string> {
    return (await this.ownedGhost(userId, trackId, revision, leaderboardId)).content
  }

  private async ownedGhost(userId: string, trackId: string, revision: string, leaderboardId: string) {
    if (!isDigest(leaderboardId)) throw new HttpError(HTTP_STATUS.notFound, 'Ghost not found.')
    await requireOwnedRevision(this.tracks, userId, trackId, revision)
    const row = await this.records.read(leaderboardId, recordId(userId))
    if (!row || row.userId !== userId) throw new HttpError(HTTP_STATUS.notFound, 'Ghost not found.')
    requireRecord(row, leaderboardId, trackId, revision)
    const content = await this.ghosts.read(ghostKey(row))
    if (content === null || digest(content) !== row.ghostDigest || Buffer.byteLength(content, 'utf8') !== row.ghostBytes) {
      throw new Error('Verified ghost is missing or corrupted.')
    }
    return { record: row, content }
  }
}
