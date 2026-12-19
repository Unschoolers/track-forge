/** An unwired policy. The repository adapter must atomically claim the identity
 * and create a coordinated deletion job; never call the purge directly here. */
import { GUEST_RETENTION_AGE_MS } from '../../../../src/domain/progression/guestRetention.js'
export const GUEST_CLEANUP_BATCH_SIZE = 50

export type GuestCleanupCandidate = {
  id: 'guest-identity'
  userId: string
  kind: 'guest'
  state: 'active'
  lastActiveAt: number
  _etag: string
}

export type GuestCleanupPage = { rows: readonly unknown[]; continuation?: string }
export type GuestCleanupRepository = {
  /** One bounded indexed page of guest identities at or before cutoff. */
  listCandidates(cutoff: number, limit: number, continuation?: string): Promise<GuestCleanupPage>
  /** In one owner-partition transaction, recheck the supplied ETag and cutoff,
   * change active guest to purging, and create the coordinated deletion job.
   * Return false on conflict; never claim a linking or registered identity. */
  claimAndEnqueue(candidate: Readonly<GuestCleanupCandidate>, cutoff: number): Promise<boolean>
}

export type GuestCleanupReport = {
  scanned: number
  eligible: number
  claimed: number
  conflicted: number
  continuation?: string
}

export function isInactiveGuest(value: unknown, cutoff: number): value is GuestCleanupCandidate {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Number.isSafeInteger(cutoff)) return false
  const row = value as Record<string, unknown>
  return row.id === 'guest-identity' && typeof row.userId === 'string' &&
    /^guest_[a-f0-9]{32}$/.test(row.userId) && row.kind === 'guest' && row.state === 'active' &&
    typeof row.lastActiveAt === 'number' && Number.isSafeInteger(row.lastActiveAt) &&
    row.lastActiveAt >= 0 && row.lastActiveAt <= cutoff &&
    typeof row._etag === 'string' && row._etag.length > 0
}

/** Processes one bounded page. Dry run reports eligibility without any mutation.
 * An admitted job must be resumed by the coordinated deletion worker. Its identity
 * tombstone must survive both sweeps and the release fence, and all activity and
 * registration paths must honor it. This module is intentionally not registered. */
export async function runGuestCleanupPage(
  repository: GuestCleanupRepository,
  options: { now: number; dryRun: boolean; continuation?: string },
): Promise<GuestCleanupReport> {
  if (!Number.isSafeInteger(options.now) || options.now < GUEST_RETENTION_AGE_MS || typeof options.dryRun !== 'boolean')
    throw new Error('Invalid guest cleanup options.')
  const cutoff = options.now - GUEST_RETENTION_AGE_MS
  const page = await repository.listCandidates(cutoff, GUEST_CLEANUP_BATCH_SIZE, options.continuation)
  if (!Array.isArray(page.rows) || page.rows.length > GUEST_CLEANUP_BATCH_SIZE ||
      (page.continuation !== undefined && (typeof page.continuation !== 'string' || !page.continuation)))
    throw new Error('Invalid guest cleanup page.')
  const report: GuestCleanupReport = { scanned: page.rows.length, eligible: 0, claimed: 0, conflicted: 0 }
  if (page.continuation !== undefined) report.continuation = page.continuation
  for (const row of page.rows) {
    if (!isInactiveGuest(row, cutoff)) continue
    report.eligible++
    if (options.dryRun) continue
    const candidate = Object.freeze({ id: row.id, userId: row.userId, kind: row.kind, state: row.state,
      lastActiveAt: row.lastActiveAt, _etag: row._etag })
    if (await repository.claimAndEnqueue(candidate, cutoff)) report.claimed++
    else report.conflicted++
  }
  return report
}
