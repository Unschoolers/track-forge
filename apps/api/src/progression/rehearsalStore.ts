import { randomUUID } from 'node:crypto'
import type { OperationInput } from '@azure/cosmos'
import { decodeForgeProgress, FORGE_PASS } from '../../../../src/domain/progression/forgePass.js'
import { newQuestLedger } from '../../../../src/domain/progression/quests.js'
import { paintTotal } from '../../../../src/domain/progression/carPaint.js'
import { decodePaintTransaction, type PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { createRewardGrant } from '../../../../src/domain/progression/rewardGrant.js'
import { deletionJobId } from '../account/accountDeletionContract.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { transientPartitionFence } from '../infrastructure/partitionSessionFence.js'
import { writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { emptyDriverProgress } from './driverProgress.js'
import { cupRewardGrants } from './cupGrantProvenance.js'
import { rehearsalEventGrants } from './rehearsalEvents.js'
import { paintRewardGrant } from './paintGrantProvenance.js'
import { seasonRewardGrants } from './seasonGrantProvenance.js'
import { readProgress } from './repository.js'
import { enrollRehearsalPass, type PlayerProgress } from './progress.js'
import type { ActivityReceipt } from './verifiedActivity.js'
import type { RehearsalCupAttempt } from '../cups/rehearsalCupAttempt.js'

const ID = `season-rehearsal:${FORGE_PASS.id}`
const MAX_TRANSACTIONS = 4096
const MAX_ACTIVITIES = 8192

/** All mutable rehearsal data lives in this one owner-partition item. */
export interface RehearsalRun {
  readonly id: string
  readonly kind: 'season-rehearsal'
  readonly userId: string
  readonly seasonId: string
  readonly runId: string
  readonly expiresAt: number
  readonly progress: PlayerProgress
  readonly transactions: readonly PaintTransaction[]
  readonly activities: readonly ActivityReceipt[]
  readonly cupAttempts?: Readonly<Record<number, RehearsalCupAttempt>>
}

type StoredRun = RehearsalRun & { readonly _etag: string; readonly ttl: number }

function unavailable(): never {
  throw new HttpError(HTTP_STATUS.conflict, 'Season rehearsal is unavailable. Start a new run before launch.')
}

function requireOpen(now: number): void {
  if (!Number.isSafeInteger(now) || now < 0) throw new Error('Invalid rehearsal time.')
  if (Math.max(now, Date.now()) >= FORGE_PASS.startsAt) unavailable()
}

function ttl(now: number): number {
  return Math.max(1, Math.ceil((FORGE_PASS.startsAt - now) / 1000))
}

function validRunId(value: string): boolean {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
}

function validIdentity(run: RehearsalRun, userId: string): boolean {
  return run.id === ID && run.kind === 'season-rehearsal' && run.userId === userId &&
    run.seasonId === FORGE_PASS.id && run.expiresAt === FORGE_PASS.startsAt && validRunId(run.runId)
}

function validProgress(run: RehearsalRun, userId: string): boolean {
  const { progress } = run
  return progress.id === 'progress' && progress.userId === userId && progress.schemaVersion === 1 &&
    Boolean(progress.forgePass?.rehearsal && decodeForgeProgress(progress.forgePass, true)) &&
    Number.isSafeInteger(progress.revision) && progress.revision >= 1 &&
    progress.ledger.balance === paintTotal(progress.ledger.inventory)
}

function validReceipts(run: RehearsalRun, userId: string): boolean {
  if (!Array.isArray(run.transactions) || !Array.isArray(run.activities)) return false
  return run.transactions.length <= MAX_TRANSACTIONS && run.activities.length <= MAX_ACTIVITIES &&
    new Set(run.transactions.map(item => item.id)).size === run.transactions.length &&
    new Set(run.activities.map(item => item.id)).size === run.activities.length &&
    run.activities.every(item => item.userId === userId && item.kind === 'activity-receipt') &&
    run.transactions.every(item => Boolean(decodePaintTransaction(item)))
}

function validate(run: RehearsalRun, userId: string): void {
  if (!validIdentity(run, userId) || !validProgress(run, userId) || !validReceipts(run, userId) ||
      Object.keys(run.cupAttempts ?? {}).length > 64 || Buffer.byteLength(JSON.stringify(run), 'utf8') > 1_700_000)
    throw new Error('Invalid season rehearsal data.')
}

function publicRun(stored: StoredRun): RehearsalRun {
  const { id, kind, userId, seasonId, runId, expiresAt, progress, transactions, activities, cupAttempts } = stored
  return { id, kind, userId, seasonId, runId, expiresAt, progress, transactions, activities,
    ...(cupAttempts ? { cupAttempts } : {}) }
}

async function readStored(config: ApiConfig, userId: string): Promise<StoredRun | undefined> {
  try {
    const { resource } = await withCosmosRetry(() => cosmosContainer(config, 'players').item(ID, userId).read<StoredRun>())
    if (!resource) return
    validate(resource, userId)
    if (!resource._etag) throw new Error('Missing rehearsal ETag.')
    return resource
  } catch (error) {
    if (!isNotFoundError(error)) throw error
  }
}

function initialProgress(live: PlayerProgress, now: number): PlayerProgress {
  const ledger = newQuestLedger(now)
  const progress: PlayerProgress = { id: 'progress', userId: live.userId, schemaVersion: 1,
    legacyImported: live.legacyImported, revision: 1, activityWeek: ledger.weekly.id, activityIds: [],
    ownedOutfits: live.ownedOutfits, equippedOutfits: live.equippedOutfits,
    profileAvatarId: live.profileAvatarId, vintageSkin: live.vintageSkin, monsterTruckSkin: live.monsterTruckSkin,
    sleighSkin: live.sleighSkin, studioSkins: live.studioSkins, giftedAvatarRewards: live.giftedAvatarRewards,
    ledger: { ...ledger, inventory: live.ledger.inventory, balance: live.ledger.balance,
      ...(live.ledger.paintGarage ? { paintGarage: live.ledger.paintGarage } : {}) },
    driverProgress: live.driverProgress ? { ...live.driverProgress, active: undefined, receipts: [], rateEntries: [] } : emptyDriverProgress() }
  return enrollRehearsalPass(progress)
}

function deletionFence(userId: string): OperationInput[] {
  return transientPartitionFence('userId', userId, deletionJobId)
}

function expiryPatch(runId: string, revision: number, etag: string | undefined, operations: ({ op: 'set'; path: string; value: unknown } | { op: 'remove'; path: string })[]): OperationInput {
  return { operationType: 'Patch', id: ID, ...(etag ? { ifMatch: etag } : {}), resourceBody: {
    condition: `FROM c WHERE c.runId = ${JSON.stringify(runId)} AND c.progress.revision = ${revision} AND GetCurrentTimestamp() < c.expiresAt`,
    operations,
  } }
}

function grants(before: PlayerProgress, after: PlayerProgress, now: number, runId: string): OperationInput[] {
  return seasonRewardGrants(before, after, now, runId).map(grant => ({
    operationType: 'Create' as const, resourceBody: JSON.parse(JSON.stringify(grant)),
  }))
}

function paintGrants(userId: string, transactions: readonly PaintTransaction[], runId: string): OperationInput[] {
  return transactions.flatMap(transaction => {
    const grant = paintRewardGrant(userId, transaction)
    if (!grant) return []
    const scoped = createRewardGrant({ userId, sourceType: grant.sourceType, sourceId: grant.sourceId,
      seasonId: grant.seasonId ?? FORGE_PASS.id, grantedAt: grant.grantedAt, items: grant.items, isTest: true, testRunId: runId })
    return [{ operationType: 'Create' as const, resourceBody: JSON.parse(JSON.stringify(scoped)) }]
  })
}

function requireAppendOnly<T>(before: readonly T[], after: readonly T[]): void {
  if (after.length < before.length || before.some((item, index) => JSON.stringify(item) !== JSON.stringify(after[index])))
    throw new Error('Rehearsal receipts cannot be changed.')
}

export async function startRehearsal(config: ApiConfig, userId: string, now: number): Promise<RehearsalRun> {
  requireOpen(now)
  await requireAccountNotDeleting(config, userId)
  for (let attempt = 0; attempt < 5; attempt++) {
    const existing = await readStored(config, userId)
    requireOpen(now)
    if (existing) return publicRun(existing)
    const live = await readProgress(config, userId)
    if (!live || live.accountDeletionRequestedAt !== undefined) unavailable()
    const progress = initialProgress(live, now)
    const run: RehearsalRun = { id: ID, kind: 'season-rehearsal', userId, seasonId: FORGE_PASS.id,
      runId: randomUUID(), expiresAt: FORGE_PASS.startsAt, progress, transactions: [], activities: [] }
    validate(run, userId)
    const operations: OperationInput[] = [
      ...deletionFence(userId),
      { operationType: 'Create', resourceBody: JSON.parse(JSON.stringify({ ...run, ttl: ttl(now) })) },
      // Check the database clock inside the transaction, including first creation.
      expiryPatch(run.runId, run.progress.revision, undefined, [{ op: 'set', path: '/ttl', value: ttl(now) }]),
      ...grants({ ...progress, forgePass: undefined }, progress, now, run.runId),
    ]
    if (await writePlayerOwnerBatch(config, userId, operations)) {
      requireOpen(now)
      return run
    }
  }
  requireOpen(now)
  throw new HttpError(HTTP_STATUS.conflict, 'Season rehearsal changed. Retry.')
}

export async function readRehearsal(config: ApiConfig, userId: string, runId: string, now: number): Promise<RehearsalRun> {
  requireOpen(now)
  if (!validRunId(runId)) unavailable()
  await requireAccountNotDeleting(config, userId)
  const stored = await readStored(config, userId)
  requireOpen(now)
  if (!stored || stored.runId !== runId) unavailable()
  return publicRun(stored)
}

export async function changeRehearsal(config: ApiConfig, userId: string, runId: string,
  change: (run: RehearsalRun) => RehearsalRun, now: number): Promise<RehearsalRun> {
  requireOpen(now)
  if (!validRunId(runId)) unavailable()
  for (let attempt = 0; attempt < 5; attempt++) {
    const stored = await readStored(config, userId)
    requireOpen(now)
    if (!stored || stored.runId !== runId) unavailable()
    const current = publicRun(stored)
    const changed = change(structuredClone(current))
    if (changed.id !== current.id || changed.kind !== current.kind || changed.userId !== userId ||
        changed.runId !== runId || changed.seasonId !== current.seasonId || changed.expiresAt !== current.expiresAt ||
        changed.progress.id !== 'progress' || changed.progress.userId !== userId)
      throw new Error('Rehearsal identity cannot change.')
    validate(changed, userId)
    requireAppendOnly(current.transactions, changed.transactions)
    requireAppendOnly(current.activities, changed.activities)
    if (JSON.stringify(changed) === JSON.stringify(current)) {
      await requireAccountNotDeleting(config, userId)
      requireOpen(now)
      return current
    }
    const next: RehearsalRun = { ...changed, progress: { ...changed.progress, revision: current.progress.revision + 1 } }
    const patch = expiryPatch(runId, current.progress.revision, stored._etag, [
      { op: 'set', path: '/progress', value: next.progress },
      { op: 'set', path: '/transactions', value: next.transactions },
      { op: 'set', path: '/activities', value: next.activities },
      { op: 'set', path: '/ttl', value: ttl(now) },
      ...(next.cupAttempts ? [{ op: 'set' as const, path: '/cupAttempts', value: next.cupAttempts }] : []),
      ...(current.cupAttempts && !next.cupAttempts ? [{ op: 'remove' as const, path: '/cupAttempts' }] : []),
    ])
    const operations: OperationInput[] = [...deletionFence(userId), patch,
      ...grants(current.progress, next.progress, now, runId),
      ...cupRewardGrants(current.progress, next.progress, now, undefined, runId).map(grant => ({
        operationType: 'Create' as const, resourceBody: JSON.parse(JSON.stringify(grant)),
      })),
      ...rehearsalEventGrants(current.progress, next.progress, now, runId).map(grant => ({
        operationType: 'Create' as const, resourceBody: JSON.parse(JSON.stringify(grant)),
      })),
      ...paintGrants(userId, next.transactions.slice(current.transactions.length), runId)]
    if (await writePlayerOwnerBatch(config, userId, operations)) {
      requireOpen(now)
      return next
    }
  }
  requireOpen(now)
  throw new HttpError(HTTP_STATUS.conflict, 'Season rehearsal changed. Retry.')
}

export async function closeRehearsal(config: ApiConfig, userId: string, runId: string, now: number): Promise<void> {
  if (!Number.isSafeInteger(now) || now < 0 || !validRunId(runId)) unavailable()
  for (let attempt = 0; attempt < 5; attempt++) {
    const stored = await readStored(config, userId)
    if (!stored) return
    if (stored.runId !== runId) unavailable()
    const closeFence: OperationInput = { operationType: 'Patch', id: ID, ifMatch: stored._etag, resourceBody: {
      condition: `FROM c WHERE c.runId = ${JSON.stringify(runId)} AND c.progress.revision = ${stored.progress.revision}`,
      operations: [{ op: 'set', path: '/ttl', value: 1 }],
    } }
    // The preceding conditional patch serializes the delete. The patch changes
    // the item ETag, so its original ETag cannot guard the following delete.
    const operations: OperationInput[] = [...deletionFence(userId), closeFence,
      { operationType: 'Delete', id: ID }]
    if (await writePlayerOwnerBatch(config, userId, operations)) return
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Season rehearsal changed. Retry.')
}
