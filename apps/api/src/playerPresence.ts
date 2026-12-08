import { cosmosContainer } from './cloudCosmos.js'
import type { ApiConfig } from './config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'

const DAY = 86_400_000
type Presence = { id: 'inbox-presence'; kind: 'inbox-presence'; userId: string; lastConnectedAt: number; _etag?: string }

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
export async function activePlayerIds(config: ApiConfig, now: number): Promise<string[]> {
  const cutoff = now - 90 * DAY
  const players = cosmosContainer(config, 'players')
  const cutoffParam = { name: '@cutoff', value: cutoff }
  const secondsParam = { name: '@seconds', value: Math.floor(cutoff / 1000) }
  const [presence, progress, sessions, deleting] = await Promise.all([
    withCosmosRetry(() => players.items.query<string>({
      query: 'SELECT VALUE c.userId FROM c WHERE c.kind = "inbox-presence" AND c.lastConnectedAt >= @cutoff',
      parameters: [cutoffParam],
    }).fetchAll()),
    withCosmosRetry(() => players.items.query<string>({
      query: 'SELECT VALUE c.userId FROM c WHERE c.id = "progress" AND c._ts >= @seconds',
      parameters: [secondsParam],
    }).fetchAll()),
    process.env.TRACKFORGE_SESSIONS_ENABLED === 'true' ? withCosmosRetry(() => cosmosContainer(config, 'sessions').items.query<string>({
      query: 'SELECT VALUE c.userId FROM c WHERE c.kind = "device-session" AND c._ts >= @seconds',
      parameters: [secondsParam],
    }).fetchAll()).then(page => page.resources) : Promise.resolve([] as string[]),
    withCosmosRetry(() => players.items.query<string>({
      query: 'SELECT VALUE c.userId FROM c WHERE c.kind = "account-deletion-job"',
    }).fetchAll()),
  ])
  const excluded = new Set(deleting.resources)
  return [...new Set([...presence.resources, ...progress.resources, ...sessions])]
    .filter(id => typeof id === 'string' && /^[0-9]{1,128}$/.test(id) && !excluded.has(id)).sort()
}
