import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import type { Container, FeedOptions, QueryIterator, SqlQuerySpec } from '@azure/cosmos'
import { readCurrentPartitionItem, requirePartitionSession } from '../infrastructure/partitionSessionFence.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { deletionJobId, ownsCupRecord } from './accountDeletionContract.js'
import { ANNOUNCEMENT_PARTITION, audienceMember, type AudienceChunk } from '../social/announcementAudience.js'
import { digest, isDigest } from '../tracks/trackBackup.js'
import { erasePublicTrackVote, publicTrackVoteId } from '../marketplace/trackMarketplace.js'
import { isTrackShortCode } from '../../../../src/domain/track/trackDiscovery.js'
import { purgeFriendStep } from '../social/friendRepository.js'
import { isWeeklyCupId, SOLO_CUP_DIFFICULTY } from '../../../../src/domain/race/cupLeaderboard.js'
import { weeklyBoardPartition } from '../cups/cupPodium.js'
import { activeCupWeek } from '../cups/cupEffectiveSchedule.js'
import { eraseOfficialCupAttempt } from '../cups/cupOrderedAttemptRetirement.js'
import { erasePartitionedCupStep } from '../cups/cupPartitionErasure.js'
import { cupOwnerInventoryId } from '../cups/cupOwnerInventory.js'
import { usesCupPartition } from '../cups/cupStorageLocation.js'
import { orderedCupAttemptId } from '../cups/cupOrderedAttempt.js'
import { withCupScoreWriter } from '../cups/cupScoreWriter.js'
import { isPushDeviceId, PUSH_DEVICE_KIND } from '../notifications/pushDeviceIdentity.js'

import { CUP_STAGE, RECORD_STAGE, DELETION_STAGE_COUNT, validDeletionCheckpoint, type DeletionCheckpoint } from './accountDeletionCheckpoint.js'
export { validDeletionCheckpoint, type DeletionCheckpoint } from './accountDeletionCheckpoint.js'
type Row = { id: string; _etag: string; kind?: string; userId?: string; owner?: string; trackId?: string; leaderboardId?: string; ghostId?: string; code?: string; ownerTrackId?: string; projectionId?: string }
const projection = 'SELECT c.id,c._etag,c.kind,c.userId,c.owner,c.trackId,c.leaderboardId,c.ghostId,c.code,c.ownerTrackId,c.projectionId FROM c WHERE '
const MAX_WORK = 32
const PAGE_SIZE = 12
// The numeric positions are persisted in active deletion jobs.
const sweep = [purgeSessions, purgeLegacyCup, purgeRecords, purgeTracks, purgePersonalGhosts, purgeNameRegistry, purgePlayerData, purgeInbox, purgeAnnouncementAudience, purgeSentChallenges, purgeFriends] as const
if (sweep.length !== DELETION_STAGE_COUNT) throw new Error('Account deletion stage contract changed.')


function query(container: Container, where: string, parameters: SqlQuerySpec['parameters'], options: FeedOptions = {}) {
  return container.items.query<Row>({ query: projection + where, parameters }, options)
}
function readOwner(container: Container, userId: string, scope: OwnerQueryScope = {}) {
  return query(container, `c.userId = @user${scope.excludeJob ? ' AND c.id != @job' : ''}${scope.preserveGuestIdentity ? ' AND c.id != @guestIdentity' : ''}${scope.preserveGoogleBinding ? ' AND c.id != @googleBinding' : ''}`, [
    { name: '@user', value: userId }, ...(scope.excludeJob ? [{ name: '@job', value: deletionJobId }] : []),
    ...(scope.preserveGuestIdentity ? [{ name: '@guestIdentity', value: 'guest-identity' }] : []),
    ...(scope.preserveGoogleBinding ? [{ name: '@googleBinding', value: 'google-identity' }] : []),
  ], { ...(scope.partition ? { partitionKey: scope.partition } : {}), ...(scope.sessionToken ? { sessionToken: scope.sessionToken } : {}), maxItemCount: PAGE_SIZE })
}
async function deleteOwned(container: Container, row: Row, partition: string) {
  if (typeof row.id !== 'string' || !row.id || typeof row._etag !== 'string' || !row._etag || !partition) throw new Error('Invalid account data address.')
  try {
    await withCosmosRetry(() => container.item(row.id, partition).delete({ accessCondition: { type: 'IfMatch', condition: row._etag } }))
  } catch (error) { if (!isNotFoundError(error)) throw error }
}

type Budget = { used: number }
type PageResult = { rows: Row[]; exhausted: boolean }
async function nextPage(iterator: QueryIterator<Row>, budget: Budget): Promise<PageResult | undefined> {
  const startedWithFullBudget = budget.used === 0
  let fetched = false
  while (budget.used < MAX_WORK && (!fetched || iterator.hasMoreResults())) {
    budget.used++
    fetched = true
    // The worker can retry from a durable boundary if a stateful iterator fails.
    const page = await iterator.fetchNext()
    const exhausted = !iterator.hasMoreResults()
    if (page.resources.length > 0 || exhausted) return { rows: page.resources, exhausted }
  }
  if (startedWithFullBudget && fetched) throw new Error('Cosmos query exceeded the bounded empty-page retry budget.')
  return undefined
}

/** Requery the shrinking match set after emptying each page. */
async function drainPages(budget: Budget, read: () => QueryIterator<Row>, remove: (row: Row) => Promise<void>): Promise<boolean> {
  while (budget.used < MAX_WORK) {
    const page = await nextPage(read(), budget)
    if (!page) return false
    for (const row of page.rows) {
      if (budget.used >= MAX_WORK) return false
      await remove(row)
      budget.used++
    }
    if (page.exhausted) return true
  }
  return false
}

type OwnerQueryScope = { partition?: string; excludeJob?: boolean; preserveGuestIdentity?: boolean; preserveGoogleBinding?: boolean; sessionToken?: string }

function drainOwner(container: Container, userId: string, budget: Budget,
  scope: OwnerQueryScope, remove: (row: Row) => Promise<void>): Promise<boolean> {
  return drainPages(budget, () => readOwner(container, userId, scope), remove)
}

type PurgeContext = {
  config: ApiConfig; userId: string; players: Container; tracks: Container; records: Container; ghosts: Container; sessions: Container; inbox: Container
  registry: string; syncPartition: string; playerSession: string; preserveGuestIdentity: boolean; preserveGoogleBinding: boolean; budget: Budget; cursor: string | undefined; recordBoard: string | undefined
}

function checkpointFor(context: PurgeContext, stage: number): DeletionCheckpoint {
  if (stage === CUP_STAGE && context.cursor) return { stage, cursor: context.cursor }
  if (stage === RECORD_STAGE && context.recordBoard) return { stage, recordBoard: context.recordBoard }
  return { stage }
}

function validAccountSession(row: Row): boolean {
  return (row.kind === 'device-session' && /^[a-f0-9]{32}$/.test(row.id)) ||
    (row.kind === PUSH_DEVICE_KIND && isPushDeviceId(row.id))
}

async function purgeSessions(context: PurgeContext): Promise<boolean> {
  const { sessions, userId, budget } = context
  return drainOwner(sessions, userId, budget, {}, async row => {
    if (row.userId !== userId || !validAccountSession(row)) throw new Error('Invalid account session.')
    await deleteOwned(sessions, row, row.id)
  })
}

/** Retire all owner attempts before deleting scores or any proof/ghost rows.
 * The completion marker shrinks this bounded query across worker retries;
 * preserve existing deletion checkpoint stage numbers. */
async function purgeOfficialCupAttempts(context: PurgeContext): Promise<boolean> {
  const { config, players, userId, budget } = context
  const read = () => query(players, 'c.userId = @user AND c.kind = @kind AND NOT IS_DEFINED(c.erasureComplete)', [
    { name: '@user', value: userId }, { name: '@kind', value: 'official-cup-attempt' },
  ], { partitionKey: userId, maxItemCount: PAGE_SIZE, sessionToken: context.playerSession })
  return drainPages(budget, read, async row => {
    const week = Number(row.id.split(':').at(-1))
    if (row.userId !== userId || row.kind !== 'official-cup-attempt' || !isWeeklyCupId(week) || row.id !== orderedCupAttemptId(week))
      throw new Error('Invalid account Cup attempt.')
    const retired = await eraseOfficialCupAttempt(config, { userId, week })
    if (!retired?.erasureComplete) throw new Error('Cup attempt retirement is not complete.')
  })
}

/** Owner inventory was registered before any dedicated Cup writes. Use the
 * existing owner-partition deletion consistency contract, never a global
 * query across cups to infer the owner's erasure is complete. */
async function purgeDedicatedCupInventory(context: PurgeContext): Promise<boolean> {
  const { config, players, userId, budget } = context
  if (budget.used >= MAX_WORK) return false
  const read = () => query(players, 'c.userId = @user AND c.kind = @kind AND NOT IS_DEFINED(c.erasureComplete)', [
    { name: '@user', value: userId }, { name: '@kind', value: 'cup-owner-inventory' },
  ], { partitionKey: userId, maxItemCount: 1, sessionToken: context.playerSession })
  const page = await nextPage(read(), budget)
  if (!page) return false
  if (!page.rows.length) return page.exhausted
  const row = page.rows[0]
  if (!row) return false
  const week = Number(row.id.split(':').at(-1))
  if (row.userId !== userId || row.kind !== 'cup-owner-inventory' || !isWeeklyCupId(week) ||
      !usesCupPartition(week) || row.id !== cupOwnerInventoryId(week)) throw new Error('Invalid dedicated Cup inventory.')
  await erasePartitionedCupStep(config, { userId, week })
  // One bounded Cup step per deletion invocation; retain the existing checkpoint.
  return false
}

async function purgeLegacyCup(context: PurgeContext): Promise<boolean> {
  if (!await purgeDedicatedCupInventory(context) || !await purgeOfficialCupAttempts(context)) return false
  const { records, userId, budget } = context
  while (budget.used < MAX_WORK) {
    const where = `c.kind = @kind AND (c.userId = @user OR NOT IS_DEFINED(c.userId))${context.cursor ? ' AND c.id > @after' : ''}`
    const parameters: SqlQuerySpec['parameters'] = [
      { name: '@kind', value: 'casual-cup-best' }, { name: '@user', value: userId },
      ...(context.cursor ? [{ name: '@after', value: context.cursor }] : []),
    ]
    const page = await nextPage(query(records, `${where} ORDER BY c.id`, parameters,
      { maxItemCount: Math.min(PAGE_SIZE, MAX_WORK - budget.used) }), budget)
    if (!page) return false
    if (!await purgeLegacyCupPage(context, page.rows)) return false
    if (page.exhausted) return true
  }
  return false
}

/** Erasure participates in the live solo board's fence. After closure the
 * anonymized frozen rank distribution no longer depends on personal records. */
async function eraseCupRank(context: PurgeContext, row: Row, board: string): Promise<void> {
  const { config, records } = context
  const week = await activeCupWeek(config, Date.now())
  if (isWeeklyCupId(week) && weeklyBoardPartition(week, SOLO_CUP_DIFFICULTY) === board) {
    await withCupScoreWriter(config, week, write => write(() => deleteOwned(records, row, board)))
  } else await deleteOwned(records, row, board)
}

async function purgeLegacyCupPage(context: PurgeContext, rows: readonly Row[]): Promise<boolean> {
  const { userId, budget } = context
  for (const row of rows) {
    if (budget.used >= MAX_WORK) return false
    if (row.userId !== undefined && row.userId !== userId) throw new Error('Invalid account Cup record owner.')
    if (row.leaderboardId && ownsCupRecord({ ...row, kind: row.kind ?? '', leaderboardId: row.leaderboardId }, userId)) {
      if (row.projectionId !== undefined) throw new Error('Verified Cup score must be retired before account erasure.')
      await eraseCupRank(context, row, row.leaderboardId)
      budget.used++
    }
    // Unowned legacy rows stay in place, but cannot pin this keyset scan.
    context.cursor = row.id
  }
  return true
}

async function drainVerifiedHistory(context: PurgeContext): Promise<boolean> {
  const { records, ghosts, userId, budget } = context
  const board = context.recordBoard
  if (!board) throw new Error('Missing verified account board checkpoint.')
  const recordId = digest(JSON.stringify(['player', userId]))
  if (budget.used + 1 >= MAX_WORK) return false
  budget.used++
  let record: Row | undefined
  try { record = (await withCosmosRetry(() => records.item(recordId, board).read<Row>())).resource ?? undefined }
  catch (error) { if (!isNotFoundError(error)) throw error }
  if (record && (record.userId !== userId || record.kind !== 'verified-best' || record.id !== recordId || record.leaderboardId !== board)) throw new Error('Invalid resumed verified account record.')
  const ghostId = digest(JSON.stringify([board, recordId]))
  const readVersions = () => query(ghosts, 'c.ghostId = @id AND c.kind = @kind', [
    { name: '@id', value: ghostId }, { name: '@kind', value: 'verified-ghost' },
  ], { partitionKey: ghostId, maxItemCount: PAGE_SIZE })
  const drained = await drainPages(budget, readVersions, async version => {
    if (version.kind !== 'verified-ghost' || version.ghostId !== ghostId || !isDigest(version.id)) throw new Error('Invalid account ghost version.')
    await deleteOwned(ghosts, version, ghostId)
  })
  if (!drained) return false
  if (record) {
    if (budget.used >= MAX_WORK) return false
    await deleteOwned(records, record, board)
    budget.used++
  }
  context.recordBoard = undefined
  return true
}

async function purgeRecords(context: PurgeContext): Promise<boolean> {
  const { records, userId, budget } = context
  while (budget.used < MAX_WORK) {
    if (context.recordBoard) {
      if (!await drainVerifiedHistory(context)) return false
      continue
    }
    const page = await nextPage(readOwner(records, userId), budget)
    if (!page) return false
    const outcome = await purgeRecordPage(context, page.rows)
    if (outcome === 'budget') return false
    if (outcome === 'verified') continue
    if (page.exhausted) return true
  }
  return false
}

async function purgeRecordPage(context: PurgeContext, rows: readonly Row[]): Promise<'budget' | 'verified' | 'done'> {
  const { records, userId, budget, syncPartition } = context
  for (const row of rows) {
    if (budget.used >= MAX_WORK) return 'budget'
    if (row.userId !== userId || !isDigest(row.leaderboardId)) throw new Error('Invalid account record.')
    if (row.kind === 'verified-best' && row.id === digest(JSON.stringify(['player', userId]))) {
      context.recordBoard = row.leaderboardId
      return 'verified'
    }
    if (row.kind === 'arcade-best' && isDigest(row.leaderboardId) && row.id === digest(userId)) {
      await deleteOwned(records, row, row.leaderboardId)
      budget.used++
      continue
    }
    if (row.kind !== 'personal-sync' || row.leaderboardId !== syncPartition) throw new Error('Unknown account record.')
    await deleteOwned(records, row, row.leaderboardId)
    budget.used++
  }
  return 'done'
}

function validPurgeTrack(row: Row, syncPartition: string): boolean {
  switch (row.kind) {
    case 'public-track': return row.id === 'published'
    case 'private-track-revision': return isDigest(row.id)
    case 'personal-sync':
    case 'personal-sync-migration-backup':
    case 'personal-sync-received': return row.trackId === syncPartition
    default: return false
  }
}

async function purgeTracks(context: PurgeContext): Promise<boolean> {
  const { tracks, userId, budget, syncPartition } = context
  return drainOwner(tracks, userId, budget, {}, async row => {
    if (row.userId !== userId) throw new Error('Invalid account track owner.')
    if (row.kind === 'public-track-vote') {
      if (!isDigest(row.trackId) || row.id !== publicTrackVoteId(userId)) throw new Error('Invalid account vote.')
      await erasePublicTrackVote(tracks, userId, row.trackId)
      return
    }
    if (row.kind === 'public-track-code-index') {
      if (row.id !== 'public-code-index' || !isTrackShortCode(row.code) ||
          row.trackId !== `public-code:${row.code}` || !isDigest(row.ownerTrackId)) throw new Error('Invalid account public track code index.')
      const { userId: _userId, ownerTrackId: _ownerTrackId, _etag, ...permanentCode } = row
      await withCosmosRetry(() => tracks.item(row.id, row.trackId).replace(permanentCode, {
        accessCondition: { type: 'IfMatch', condition: row._etag },
      }))
      return
    }
    if (row.kind === 'public-track-code-claim') {
      if (row.id !== 'public-code-claim' || !isTrackShortCode(row.code) || !isDigest(row.trackId)) throw new Error('Invalid account public track code claim.')
      await deleteOwned(tracks, row, row.trackId)
      return
    }
    if (!isDigest(row.trackId) || !validPurgeTrack(row, syncPartition)) throw new Error('Invalid account track.')
    await deleteOwned(tracks, row, row.trackId)
  })
}

async function purgePersonalGhosts(context: PurgeContext): Promise<boolean> {
  const { ghosts, userId, budget, syncPartition } = context
  return drainOwner(ghosts, userId, budget, { partition: syncPartition }, async row => {
    if (row.userId !== userId || row.kind !== 'personal-sync' || row.ghostId !== syncPartition || !isDigest(row.id)) throw new Error('Invalid account ghost.')
    await deleteOwned(ghosts, row, syncPartition)
  })
}

async function purgeNameRegistry(context: PurgeContext): Promise<boolean> {
  const { players, registry, userId, budget } = context
  const readNames = () => query(players, 'c.userId = @registry AND c.owner = @user', [
    { name: '@registry', value: registry }, { name: '@user', value: userId },
  ], { partitionKey: registry, maxItemCount: PAGE_SIZE })
  return drainPages(budget, readNames, async row => {
    if (row.userId !== registry || row.owner !== userId || !((row.kind === 'player-name-owner' && row.id === `owner:${digest(userId)}`) ||
        (row.kind === 'player-name-reservation' && /^name:[a-f0-9]{64}$/.test(row.id)))) throw new Error('Invalid account name reservation.')
    await deleteOwned(players, row, registry)
  })
}

async function purgePlayerData(context: PurgeContext): Promise<boolean> {
  if (!await purgeDedicatedCupInventory(context) || !await purgeOfficialCupAttempts(context)) return false
  const { players, userId, budget } = context
  return drainOwner(players, userId, budget, { partition: userId, excludeJob: true, preserveGuestIdentity: context.preserveGuestIdentity, preserveGoogleBinding: context.preserveGoogleBinding, sessionToken: context.playerSession }, async row => {
    if (row.userId !== userId) throw new Error('Invalid account item.')
    await deleteOwned(players, row, userId)
  })
}

async function purgeInbox(context: PurgeContext): Promise<boolean> {
  const { inbox, userId, budget } = context
  return drainOwner(inbox, userId, budget, { partition: userId }, async row => {
    if (row.userId !== userId || !['inbox-message', 'track-challenge', 'track-challenge-sent', 'track-challenge-quota'].includes(row.kind ?? '')) throw new Error('Invalid account inbox message.')
    await deleteOwned(inbox, row, userId)
  })
}

/** Remove pseudonymous audience membership too; recreating an account cannot revive old gifts. */
async function purgeAnnouncementAudience(context: PurgeContext): Promise<boolean> {
  const { inbox, userId, budget } = context
  const member = audienceMember(userId)
  return drainPages(budget, () => query(inbox, 'c.kind = "announcement-audience" AND ARRAY_CONTAINS(c.members, @member)',
    [{ name: '@member', value: member }], { partitionKey: ANNOUNCEMENT_PARTITION, maxItemCount: PAGE_SIZE }), async row => {
    if (row.kind !== 'announcement-audience' || row.userId !== ANNOUNCEMENT_PARTITION) throw new Error('Invalid announcement audience.')
    const item = inbox.item(row.id, ANNOUNCEMENT_PARTITION)
    try {
      const { resource: chunk } = await withCosmosRetry(() => item.read<AudienceChunk>())
      if (!chunk) return
      if (!chunk._etag || chunk.kind !== 'announcement-audience' || !Array.isArray(chunk.members)) throw new Error('Invalid audience chunk.')
      const { _etag, ...document } = chunk
      await withCosmosRetry(() => item.replace({ ...document, members: chunk.members.filter(value => value !== member),
        ttl: Math.max(1, Math.ceil((chunk.expiresAt - Date.now()) / 1000)) }, { accessCondition: { type: 'IfMatch', condition: _etag } }))
    } catch (error) { if (!isNotFoundError(error)) throw error }
  })
}

/** Only account erasure needs a cross-partition scan; normal inbox operations stay partition-scoped. */
async function purgeSentChallenges(context: PurgeContext): Promise<boolean> {
  const { inbox, userId, budget } = context
  return drainPages(budget, () => query(inbox, 'c.kind = "track-challenge" AND c.owner = @user',
    [{ name: '@user', value: userId }], { maxItemCount: PAGE_SIZE }), async row => {
    if (row.kind !== 'track-challenge' || row.owner !== userId || !row.userId || !row.id.startsWith('challenge:'))
      throw new Error('Invalid sent challenge.')
    await deleteOwned(inbox, row, row.userId)
  })
}

async function purgeFriends(context: PurgeContext): Promise<boolean> {
  while (context.budget.used + 4 <= MAX_WORK) {
    context.budget.used += 4
    if (await purgeFriendStep(context.players, context.userId)) return true
  }
  return false
}

async function requireGuestPurgeFence(config: ApiConfig, userId: string, kind: 'guest' | 'registered', archiveSubject?: string): Promise<void> {
  const { resource } = await readCurrentPartitionItem<{ id: string; userId: string; kind: string; state: string; linkSubject?: string; _etag?: string }>(
    cosmosContainer(config, 'players'), 'userId', userId, 'guest-identity')
  if (resource?.id !== 'guest-identity' || resource.userId !== userId ||
      resource.kind !== kind || resource.state !== (archiveSubject ? 'archived' : 'purging') || !resource._etag ||
      (archiveSubject !== undefined && resource.linkSubject !== archiveSubject))
    throw new Error('Guest deletion identity fence unavailable.')
}

/** Trusted only for the authenticated job owner. Each page read and owner item consumes a work unit. */
type PurgeScope = { preserveGuestIdentity: boolean; tombstoneKind: 'guest' | 'registered'; archiveSubject?: string }

async function purgeAccountDataInScope(config: ApiConfig, userId: string, checkpoint: DeletionCheckpoint,
  scope: PurgeScope): Promise<DeletionCheckpoint | undefined> {
  const { preserveGuestIdentity, tombstoneKind, archiveSubject } = scope
  if (!isPlayerId(userId) || (!/^[0-9]{1,128}$/.test(userId) && !preserveGuestIdentity) || !validDeletionCheckpoint(checkpoint)) throw new Error('Invalid account owner or deletion checkpoint.')
  if (!/^[0-9]{1,128}$/.test(userId)) await requireGuestPurgeFence(config, userId, tombstoneKind, archiveSubject)
  const context: PurgeContext = {
    config, userId, preserveGuestIdentity, preserveGoogleBinding: archiveSubject !== undefined,
    players: cosmosContainer(config, 'players'),
    playerSession: await requirePartitionSession(cosmosContainer(config, 'players'), 'userId', userId),
    tracks: cosmosContainer(config, 'tracks'),
    records: cosmosContainer(config, 'records'),
    ghosts: cosmosContainer(config, 'ghosts'),
    sessions: cosmosContainer(config, 'sessions'),
    inbox: cosmosContainer(config, 'inbox'),
    registry: 'player-name-registry-v1',
    syncPartition: digest(JSON.stringify(['personal-sync', userId])),
    budget: { used: 0 },
    cursor: checkpoint.cursor,
    recordBoard: checkpoint.recordBoard,
  }
  for (const [offset, step] of sweep.slice(checkpoint.stage).entries()) {
    if (!await step(context)) return checkpointFor(context, checkpoint.stage + offset)
    context.cursor = undefined
    context.recordBoard = undefined
  }
  return undefined
}

export function purgeAccountData(config: ApiConfig, userId: string, checkpoint: DeletionCheckpoint = { stage: 0 },
  preserveGuestIdentity = false, tombstoneKind: 'guest' | 'registered' = 'guest') {
  return purgeAccountDataInScope(config, userId, checkpoint, { preserveGuestIdentity, tombstoneKind })
}

/** Archive erasure retains both the old identity tombstone and the live Google binding. */
export function purgeArchivedAccountData(config: ApiConfig, userId: string, subject: string, checkpoint?: DeletionCheckpoint) {
  if (!isPlayerId(userId) || !/^[0-9]{1,128}$/.test(subject) || (!userId.startsWith('guest_') && userId !== subject))
    throw new Error('Invalid archived account owner.')
  return purgeAccountDataInScope(config, userId, checkpoint ?? { stage: 0 }, {
    preserveGuestIdentity: true, tombstoneKind: 'registered', archiveSubject: subject,
  })
}
