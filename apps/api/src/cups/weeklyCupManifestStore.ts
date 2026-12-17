import { HTTP_STATUS } from '../http/httpStatus.js'
import { isWeeklyCupId, weeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { decodeCupSnapshot, isVerifiedCup, validCupDisplayTitle, cupDisplayTitle, type CupSnapshot } from '../../../../src/domain/race/weeklyCupConfiguration.js'
import { authorityReadOptions } from '../infrastructure/cosmosAuthority.js'
import { cosmosAccountTopology, cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { cupSnapshotRevision, cupWeekPartition, historicalCupManifest, type HistoricalCupManifest } from './historicalCupManifest.js'
import { HttpError } from '../http/http.js'
import { activeCupWeek, isAdvancedSelection } from './cupEffectiveSchedule.js'
import { requireCupVerifiedRelease } from './cupPublicationRelease.js'
import { withCupScheduleWriter } from './cupScoreWriter.js'

type Admission = 'open' | 'locked' | 'closed'
export type CupManifest = Omit<HistoricalCupManifest, 'admission'> & { readonly admission: Admission }
type StoredManifest = CupManifest & { readonly _etag: string }
type RevisionRecord = Omit<CupManifest, 'id' | 'kind' | 'admission'> & {
  readonly id: string
  readonly kind: 'weekly-cup-revision'
}

function manifestItem(config: ApiConfig, week: number) {
  if (!isWeeklyCupId(week)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup week.')
  return cosmosContainer(config, 'inbox').item('manifest', cupWeekPartition(week))
}

export async function readCupManifest(config: ApiConfig, week: number, consistencyLevel?: 'Strong'): Promise<StoredManifest | undefined> {
  const item = manifestItem(config, week)
  const options = consistencyLevel ? await authorityReadOptions(config, 'inbox', cupWeekPartition(week)) : undefined
  let row: StoredManifest | undefined
  try {
    const response = await withCosmosRetry(() => item.read<StoredManifest>(options))
    // The Cosmos SDK returns an empty ItemResponse for a point-read 404.
    if (response.statusCode === 404 && response.resource === undefined) return undefined
    row = response.resource
  }
  catch (error) { if (!isNotFoundError(error)) throw error; return undefined }
  if (!row) throw new Error('Missing Cup manifest resource.')
  const snapshot = decodeCupSnapshot(row.snapshot)
  if (!snapshot || snapshot.week !== week || row.id !== 'manifest' || row.userId !== cupWeekPartition(week) ||
      row.kind !== 'weekly-cup-manifest' || row.schemaVersion !== 1 || row.ttl !== -1 ||
      !['open', 'locked', 'closed'].includes(row.admission) || !row._etag || row.revision !== cupSnapshotRevision(snapshot))
    throw new Error('Invalid stored Cup manifest.')
  if (row.displayTitle !== undefined && !validCupDisplayTitle(row.displayTitle)) throw new Error('Invalid stored Cup display title.')
  return { ...row, snapshot }
}

/** Until all competitive authority reads are migrated, require actual Strong
 * account metadata and a real query-plan probe, never a point-read override. */
export async function verifiedCupStorageReady(config: ApiConfig, week: number): Promise<boolean> {
  try {
    if ((await cosmosAccountTopology(config)).consistency !== 'Strong') return false
    await withCosmosRetry(() => cosmosContainer(config, 'inbox').items.query<string>({
      query: 'SELECT TOP 1 VALUE c.id FROM c WHERE c.userId = @partition AND c.id = "manifest"',
      parameters: [{ name: '@partition', value: cupWeekPartition(week) }],
    }, { consistencyLevel: 'Strong', forceQueryPlan: true }).fetchAll())
    return true
  } catch (error) {
    const details = error as { code?: unknown; statusCode?: unknown; message?: unknown } | null
    if (Number(details?.statusCode ?? details?.code) === 400 && typeof details?.message === 'string' &&
        /consistency\s*level\s+strong.*invalid.*consistency\s*level/i.test(details.message)) return false
    throw error
  }
}

export async function requireVerifiedCupStorage(config: ApiConfig, week: number): Promise<void> {
  if (!await verifiedCupStorageReady(config, week))
    throw new HttpError(HTTP_STATUS.conflict, 'Verified Cup scoring requires Strong Cosmos consistency. Publication is blocked.')
}

function openManifest(value: CupSnapshot, certified = false): CupManifest {
  const snapshot = decodeCupSnapshot(value)
  if (!snapshot) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid Cup configuration.')
  if (isVerifiedCup(snapshot) && !certified) throw new HttpError(HTTP_STATUS.conflict, 'Verified Cup publication requires the completed scoring pipeline.')
  return { id: 'manifest', userId: cupWeekPartition(snapshot.week), kind: 'weekly-cup-manifest',
    schemaVersion: 1, revision: cupSnapshotRevision(snapshot), snapshot, admission: 'open', ttl: -1 }
}

/** Keep immutable revision content, including replaced definitions. A revision
 * record alone is not evidence of activation; the manifest is authoritative. */
async function preserveRevision(config: ApiConfig, manifest: CupManifest): Promise<void> {
  const row: RevisionRecord = { id: `revision:${manifest.revision}`, userId: manifest.userId,
    kind: 'weekly-cup-revision', schemaVersion: 1, revision: manifest.revision, snapshot: manifest.snapshot, ttl: -1 }
  const container = cosmosContainer(config, 'inbox')
  try { await withCosmosRetry(() => container.items.create(row)) }
  catch (error) { if (!isConflictError(error)) throw error }
  const stored = (await withCosmosRetry(() => container.item(row.id, row.userId).read<RevisionRecord>())).resource
  const snapshot = decodeCupSnapshot(stored?.snapshot)
  if (!stored || !snapshot || stored.id !== row.id || stored.userId !== row.userId || stored.kind !== row.kind ||
      stored.schemaVersion !== 1 || stored.ttl !== -1 || stored.revision !== row.revision ||
      cupSnapshotRevision(snapshot) !== row.revision) throw new Error('Cup revision content conflicts.')
}

/** No implicit initialization of an active legacy week: it may already contain
 * scores. The coordinated migration must establish that admission boundary. */
export async function createFutureCupManifest(config: ApiConfig, snapshot: CupSnapshot, now: number): Promise<CupManifest> {
  return createFutureManifest(config, snapshot, now, false)
}

async function createFutureManifest(config: ApiConfig, snapshot: CupSnapshot, now: number, certified: boolean): Promise<CupManifest> {
  const manifest = openManifest(snapshot, certified)
  if (manifest.snapshot.startsAt <= now) throw new HttpError(HTTP_STATUS.conflict, 'Only future Cups can be initialized.')
  return withCupScheduleWriter(config, manifest.snapshot.week, async write => {
    if (await isAdvancedSelection(config, manifest.snapshot.week))
      throw new HttpError(HTTP_STATUS.conflict, 'Cup is no longer eligible for scheduling.')
    await preserveRevision(config, manifest)
    try { await write(() => withCosmosRetry(() => cosmosContainer(config, 'inbox').items.create(manifest))) }
    catch (error) { if (!isConflictError(error)) throw error; throw new HttpError(HTTP_STATUS.conflict, 'Cup already exists. Refresh its revision.') }
    return manifest
  })
}

/** Archive a completed bundled week without opening admission or modifying existing history. */
export async function archiveClosedLegacyCup(config: ApiConfig, week: number, now: number): Promise<CupManifest> {
  if (!isWeeklyCupId(week) || week >= weeklyCupId(now)) throw new HttpError(HTTP_STATUS.conflict, 'Only closed legacy Cups can be archived.')
  const existing = await readCupManifest(config, week)
  if (existing) return existing
  const manifest = historicalCupManifest(week)
  try { await withCosmosRetry(() => cosmosContainer(config, 'inbox').items.create(manifest)) }
  catch (error) { if (!isConflictError(error)) throw error }
  const stored = await readCupManifest(config, week)
  if (!stored) throw new Error('Closed Cup archive was not committed.')
  return stored
}

async function requireRevision(config: ApiConfig, week: number, revision: string): Promise<StoredManifest> {
  const row = await readCupManifest(config, week)
  if (!row || row.revision !== revision) throw new HttpError(HTTP_STATUS.conflict, 'Cup revision changed. Refresh the Cup.')
  return row
}

async function compareAndSet(config: ApiConfig, previous: StoredManifest, next: CupManifest): Promise<void> {
  const item = manifestItem(config, previous.snapshot.week)
  try { await withCosmosRetry(() => item.replace(next, { accessCondition: { type: 'IfMatch', condition: previous._etag } })) }
  catch (error) {
    if (!isPreconditionFailedError(error)) throw error
    throw new HttpError(HTTP_STATUS.conflict, 'Cup changed concurrently. Refresh and retry.')
  }
}

/** Internal persistence primitive only. The caller must authorize, verify track
 * availability and test receipts, and enforce the compatible-client cutover. */
export async function replaceOpenCupManifest(config: ApiConfig, revision: string, snapshot: CupSnapshot, now: number): Promise<CupManifest> {
  return replaceOpenManifest(config, revision, snapshot, now, false)
}

async function replaceOpenManifest(config: ApiConfig, revision: string, snapshot: CupSnapshot, now: number, certified: boolean): Promise<CupManifest> {
  const next = openManifest(snapshot, certified)
  if (certified && next.snapshot.startsAt <= now) throw new HttpError(HTTP_STATUS.conflict, 'Only future verified Cups may be scheduled.')
  const previous = await requireRevision(config, next.snapshot.week, revision)
  if (isVerifiedCup(previous.snapshot) || previous.admission !== 'open' || previous.snapshot.endsAt <= now)
    throw new HttpError(HTTP_STATUS.conflict, 'This Cup is locked or completed.')
  return withCupScheduleWriter(config, next.snapshot.week, async write => {
    if (await isAdvancedSelection(config, next.snapshot.week)) throw new HttpError(HTTP_STATUS.conflict, 'An advanced Cup cannot be changed.')
    const selected = await requireRevision(config, next.snapshot.week, revision)
    if (isVerifiedCup(selected.snapshot) || selected.admission !== 'open') throw new HttpError(HTTP_STATUS.conflict, 'This Cup is locked or completed.')
    await preserveRevision(config, selected)
    await preserveRevision(config, next)
    await write(() => compareAndSet(config, selected, next))
    return next
  })
}

/** Call before accepting a result, after validating the exact event revision.
 * A failed downstream score write may conservatively leave the Cup locked. */
export async function lockCupForResult(config: ApiConfig, week: number, revision: string, now: number): Promise<void> {
  if (week !== await activeCupWeek(config, now)) throw new HttpError(HTTP_STATUS.conflict, 'This Cup is not active.')
  const row = await requireRevision(config, week, revision)
  if (row.admission === 'locked') return
  if (row.admission !== 'open') throw new HttpError(HTTP_STATUS.conflict, 'This Cup is closed.')
  const { _etag: _, ...manifest } = row
  await compareAndSet(config, row, { ...manifest, admission: 'locked' })
}

/** A display-only correction is permitted even after results lock. CAS protects
 * a concurrent replacement or score admission without rewriting the revision. */
export async function renamePublishedCup(config: ApiConfig, body: Record<string, unknown>): Promise<CupManifest> {
  const { week, revision, expectedTitle, title } = body
  if (!isWeeklyCupId(week) || typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision) ||
      typeof expectedTitle !== 'string' || !validCupDisplayTitle(title))
    throw new HttpError(HTTP_STATUS.badRequest, 'Confirm the existing title, exact Cup revision and new title (1–80 characters).')
  const previous = await requireRevision(config, week, revision)
  if (cupDisplayTitle(previous) !== expectedTitle) throw new HttpError(HTTP_STATUS.conflict, 'Cup title changed. Refresh the calendar.')
  if (title === expectedTitle) return previous
  const { _etag: _, ...manifest } = previous
  const next = { ...manifest, displayTitle: title }
  await compareAndSet(config, previous, next)
  return next
}


/** Only the certified Studio publication caller can select verified scoring.
 * Ordinary legacy/automatic writers cannot select or downgrade that contract. */
export async function publishCertifiedVerifiedManifest(config: ApiConfig, snapshot: CupSnapshot,
  expected: string | null, now: number, release: Record<string, unknown>): Promise<CupManifest> {
  requireCupVerifiedRelease(release)
  if (!isVerifiedCup(snapshot) || snapshot.startsAt <= now)
    throw new HttpError(HTTP_STATUS.conflict, 'Only future verified Cups can be published.')
  await requireVerifiedCupStorage(config, snapshot.week)
  return expected === null ? createFutureManifest(config, snapshot, now, true) :
    replaceOpenManifest(config, expected, snapshot, now, true)
}
