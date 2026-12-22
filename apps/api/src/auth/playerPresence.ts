import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { readRaceMilestones, type RaceMilestones } from '../admin/playerLaunch.js'
import { deletionJobId } from '../account/accountDeletionContract.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'

const DAY = 86_400_000
const ACTIVITY_PAGE_SIZE = 100
type Presence = { id: 'inbox-presence'; kind: 'inbox-presence'; userId: string; lastConnectedAt: number; _etag?: string }
type ActivityRow = { userId?: string; lastConnectedAt?: number; _ts?: number; firstSyncedAt?: number; raceMilestones?: unknown }
type PlayerActivity = { userId: string; lastActivityAt: number; firstSyncedAt?: number; raceMilestones?: RaceMilestones }

type ActivityQueryContainer = ReturnType<typeof cosmosContainer>['items']

async function forEachActivityRow<T>(items: ActivityQueryContainer, query: string, visit: (row: T) => void, parameter?: { name: string; value: string | number }): Promise<void> {
  const iterator = items.query<T>({ query, ...(parameter ? { parameters: [parameter] } : {}) }, { maxItemCount: ACTIVITY_PAGE_SIZE })
  while (iterator.hasMoreResults()) {
    const page = await withCosmosRetry(() => iterator.fetchNext())
    for (const row of page.resources ?? []) visit(row)
  }
}

function validatePresence(row: Presence, userId: string): void {
  if (row.userId !== userId || row.kind !== 'inbox-presence' || !row._etag || !Number.isSafeInteger(row.lastConnectedAt)) {
    throw new Error('Invalid player presence.')
  }
}

function isConcurrentPresenceWrite(error: unknown): boolean {
  return isConflictError(error) || isPreconditionFailedError(error)
}

function isCurrentDay(row: Presence, now: number): boolean {
  return Math.floor(row.lastConnectedAt / DAY) >= Math.floor(now / DAY)
}

async function readPresence(item: ReturnType<ReturnType<typeof cosmosContainer>['item']>): Promise<Presence | undefined> {
  try { return (await withCosmosRetry(() => item.read<Presence>())).resource }
  catch (error) { if (!isNotFoundError(error)) throw error; return undefined }
}

/** Read one player's daily presence marker without scanning or exposing storage fields. */
export async function readPlayerLastConnectedAt(config: ApiConfig, userId: string): Promise<number | null> {
  const row = await readPresence(cosmosContainer(config, 'players').item('inbox-presence', userId));
  if (!row) return null;
  validatePresence(row, userId);
  return row.lastConnectedAt;
}

/** At most one write per UTC day. Authentication must already have succeeded. */
export async function notePlayerConnection(config: ApiConfig, userId: string, now: number): Promise<void> {
  const players = cosmosContainer(config, 'players')
  const item = players.item('inbox-presence', userId)
  for (let attempt = 0; attempt < 3; attempt++) {
    const row = await readPresence(item)
    if (row) {
      validatePresence(row, userId)
      if (isCurrentDay(row, now)) return
    }
    const value: Presence = { id: 'inbox-presence', kind: 'inbox-presence', userId, lastConnectedAt: now }
    try {
      if (row?._etag) await withCosmosRetry(() => item.replace(value, { accessCondition: { type: 'IfMatch', condition: row._etag ?? '' } }))
      else await withCosmosRetry(() => players.items.create(value))
      return
    } catch (error) { if (!isConcurrentPresenceWrite(error)) throw error }
  }
  throw new Error('Player presence changed concurrently.')
}

/** Historical fallback is explicitly approximate: progress/session modification is evidence of recent activity, not a login ledger. */
export async function activePlayerActivity(config: ApiConfig, now: number): Promise<PlayerActivity[]> {
  const cutoff = now - 90 * DAY
  const players = cosmosContainer(config, 'players')
  const cutoffParam = { name: '@cutoff', value: cutoff }
  const secondsParam = { name: '@seconds', value: Math.floor(cutoff / 1000) }
  const activity = new Map<string, PlayerActivity>()
  const include = (userId: unknown, timestamp: unknown, firstSync?: number, rawMilestones?: unknown) => {
    if (!isPlayerId(userId) || typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp)) return
    const player: PlayerActivity = activity.get(userId) ?? { userId, lastActivityAt: timestamp }
    if (typeof firstSync === 'number' && Number.isSafeInteger(firstSync) && firstSync >= 0 && firstSync <= now &&
        (player.firstSyncedAt === undefined || firstSync < player.firstSyncedAt)) {
      player.firstSyncedAt = firstSync
      const milestones = readRaceMilestones(rawMilestones)
      if (milestones) player.raceMilestones = milestones
      else delete player.raceMilestones
    }
    // Cosmos _ts is rounded to seconds. A first sync at the window boundary is activity too.
    player.lastActivityAt = Math.max(player.lastActivityAt, timestamp, player.firstSyncedAt ?? 0)
    activity.set(userId, player)
  }
  await Promise.all([
    forEachActivityRow<ActivityRow>(players.items, 'SELECT c.userId,c.lastConnectedAt FROM c WHERE c.kind = "inbox-presence" AND c.lastConnectedAt >= @cutoff', row => {
      include(row.userId, row.lastConnectedAt)
    }, cutoffParam),
    forEachActivityRow<ActivityRow>(players.items, 'SELECT c.userId,c._ts,c.firstSyncedAt,c.raceMilestones FROM c WHERE c.id = "progress" AND c._ts >= @seconds', row => {
      include(row.userId, typeof row._ts === 'number' ? row._ts * 1000 : row._ts, row.firstSyncedAt, row.raceMilestones)
    }, secondsParam),
    ...(process.env.TRACKFORGE_SESSIONS_ENABLED === 'true' ? [
      forEachActivityRow<ActivityRow>(cosmosContainer(config, 'sessions').items, 'SELECT c.userId,c._ts FROM c WHERE c.kind = "device-session" AND c._ts >= @seconds', row => {
        include(row.userId, typeof row._ts === 'number' ? row._ts * 1000 : row._ts)
      }, secondsParam),
    ] : []),
  ])
  // Registered deletions, guest cleanup and replaced profiles share this fence.
  // Read it last so an erasure begun during the activity scan wins.
  await forEachActivityRow<string>(players.items, 'SELECT VALUE c.userId FROM c WHERE c.id = @id',
    id => activity.delete(id), { name: '@id', value: deletionJobId })
  return [...activity.values()]
}

/** Stable notification audience contract: unique player IDs sorted lexicographically. */
export async function activePlayerIds(config: ApiConfig, now: number): Promise<string[]> {
  return (await activePlayerActivity(config, now)).map(row => row.userId).sort()
}
