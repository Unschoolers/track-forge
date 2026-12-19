import { digest, isDigest } from '../tracks/trackBackup.js'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { deletionJobId } from './accountDeletionContract.js'
import { validDeletionCheckpoint, type DeletionCheckpoint } from './accountDeletionCheckpoint.js'

export const ARCHIVE_RETENTION_MS = 30 * 24 * 60 * 60_000
export const accountArchiveKind = 'account-archive'
export type AccountArchive = {
  id: typeof deletionJobId
  kind: typeof accountArchiveKind
  userId: string
  subject?: string
  subjectDigest?: string
  ttl: -1
  replacementOwner: string
  archivedAt: number
  state: 'awaitingCommit' | 'retained' | 'purged'
  nextAttempt?: number
  failures?: number
  proofOwner?: string
  purgeAfter?: number
  releaseAfter?: number | null
  checkpoint?: DeletionCheckpoint
}
export type StoredAccountArchive = AccountArchive & { _etag: string }

function validArchiveAddress(row: StoredAccountArchive): boolean {
  return row.id === deletionJobId && row.kind === accountArchiveKind && isPlayerId(row.userId) &&
    /^guest_[a-f0-9]{32}$/.test(row.replacementOwner) && row.userId !== row.replacementOwner &&
    row.ttl === -1 && Number.isSafeInteger(row.archivedAt) && row.archivedAt >= 0 &&
    typeof row._etag === 'string' && row._etag.length > 0
}

function validArchiveSubject(row: StoredAccountArchive): boolean {
  return typeof row.subject === 'string' && /^[0-9]{1,128}$/.test(row.subject) &&
    (row.userId.startsWith('guest_') || row.userId === row.subject)
}

function validArchiveSchedule(row: StoredAccountArchive): boolean {
  return Number.isSafeInteger(row.nextAttempt) && (row.nextAttempt ?? -1) >= row.archivedAt &&
    Number.isSafeInteger(row.failures) && (row.failures ?? -1) >= 0 && (row.failures ?? 9) <= 8
}

function validRetention(row: StoredAccountArchive): boolean {
  if (row.proofOwner !== row.replacementOwner || !Number.isSafeInteger(row.purgeAfter)) return false
  const deadline = row.purgeAfter ?? Infinity
  return deadline >= row.archivedAt + ARCHIVE_RETENTION_MS && (row.nextAttempt ?? -1) >= deadline &&
    (row.releaseAfter === null || (Number.isSafeInteger(row.releaseAfter) && (row.releaseAfter ?? -1) >= deadline)) &&
    (row.checkpoint === undefined || validDeletionCheckpoint(row.checkpoint))
}

export function validAccountArchive(row: StoredAccountArchive): boolean {
  if (!validArchiveAddress(row)) return false
  if (row.state === 'purged') return row.subject === undefined && isDigest(row.subjectDigest)
  if (!validArchiveSubject(row) || !validArchiveSchedule(row)) return false
  if (row.state === 'awaitingCommit') return row.proofOwner === undefined && row.purgeAfter === undefined &&
    row.checkpoint === undefined && row.releaseAfter === undefined
  return row.state === 'retained' && validRetention(row)
}

export function scheduledAccountArchive(userId: string, subject: string, replacementOwner: string, archivedAt: number): AccountArchive & { subject: string } {
  return { id: deletionJobId, kind: accountArchiveKind, userId, subject, replacementOwner, archivedAt,
    state: 'awaitingCommit', nextAttempt: archivedAt, failures: 0, ttl: -1 }
}

/** A minimal fingerprint retains successor-chain proof after erasure. */
export function archiveSubjectDigest(subject: string): string {
  return digest(JSON.stringify(['account-archive-subject', subject]))
}
