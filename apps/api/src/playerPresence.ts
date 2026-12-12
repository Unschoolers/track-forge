import { cosmosContainer } from './cloudCosmos.js'
import type { ApiConfig } from './config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'

const DAY = 86_400_000
type Presence = { id: 'inbox-presence'; kind: 'inbox-presence'; userId: string; lastConnectedAt: number; _etag?: string }
type ActivityRow = { userId?: string; lastConnectedAt?: number; _ts?: number }

type ActivityQueryContainer = ReturnType<typeof cosmosContainer>['items']

async function readActivityRows<T>(items: ActivityQueryContainer, query: string, parameter?: { name: string; value: number }): Promise<T[]> {
  return (await withCosmosRetry(() => items.query<T>({ query, ...(parameter ? { parameters: [parameter] } : {}) }).fetchAll())).resources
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
export async function activePlayerActivity(config: ApiConfig, now: number): Promise<{ userId: string; lastActivityAt: number }[]> {
  const cutoff = now - 90 * DAY
  const players = cosmosContainer(config, 'players')
  const cutoffParam = { name: '@cutoff', value: cutoff }
  const secondsParam = { name: '@seconds', value: Math.floor(cutoff / 1000) }
  const [presence, progress, sessions, deleting] = await Promise.all([
    readActivityRows<ActivityRow>(players.items, 'SELECT c.userId,c.lastConnectedAt FROM c WHERE c.kind = "inbox-presence" AND c.lastConnectedAt >= @cutoff', cutoffParam),
    readActivityRows<ActivityRow>(players.items, 'SELECT c.userId,c._ts FROM c WHERE c.id = "progress" AND c._ts >= @seconds', secondsParam),
    process.env.TRACKFORGE_SESSIONS_ENABLED === 'true'
      ? readActivityRows<ActivityRow>(cosmosContainer(config, 'sessions').items, 'SELECT c.userId,c._ts FROM c WHERE c.kind = "device-session" AND c._ts >= @seconds', secondsParam)
      : Promise.resolve([] as ActivityRow[]),
    readActivityRows<string | { userId?: string }>(players.items, 'SELECT VALUE c.userId FROM c WHERE c.kind = "account-deletion-job"'),
  ])
  const lastActivity = new Map<string, number>()
  const include = (row: ActivityRow, timestamp: number) => {
    if (typeof row.userId !== 'string' || !/^[0-9]{1,128}$/.test(row.userId) || !Number.isSafeInteger(timestamp)) return
    lastActivity.set(row.userId, Math.max(lastActivity.get(row.userId) ?? 0, timestamp))
  }
  for (const row of presence) if (typeof row.lastConnectedAt === 'number') include(row, row.lastConnectedAt)
  for (const row of [...progress, ...sessions]) if (typeof row._ts === 'number') include(row, row._ts * 1000)
  const excluded = new Set(deleting.map(row => typeof row === 'string' ? row : row.userId).filter((id): id is string => typeof id === 'string'))
  return [...lastActivity].filter(([id]) => !excluded.has(id))
    .map(([userId, lastActivityAt]) => ({ userId, lastActivityAt }))
}

/** Stable notification audience contract: unique, numeric IDs sorted lexicographically. */
export async function activePlayerIds(config: ApiConfig, now: number): Promise<string[]> {
  return (await activePlayerActivity(config, now)).map(row => row.userId).sort()
}
