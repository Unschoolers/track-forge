import { app, type HttpRequest, type InvocationContext } from '@azure/functions'
import { cosmosContainer } from './cloudCosmos.js'
import { ADMIN_ORIGIN, authorizeModerator } from './adminIdentity.js'
import { getConfig } from './config.js'
import { HttpError, response } from './http.js'
import { withCosmosRetry } from './cosmosErrors.js'

const DAY = 86_400_000
type ActivityRow = { userId?: string; lastConnectedAt?: number; _ts?: number }
type DeletionRow = { userId?: string }
type Items = ReturnType<typeof cosmosContainer>['items']

async function read<T>(items: Items, query: string, cutoff: number): Promise<T[]> {
  const result = await withCosmosRetry(() => items.query<T>({ query, parameters: [{ name: '@cutoff', value: cutoff }] }).fetchAll())
  return result.resources
}

/** Approximate engagement from existing daily presence and modification timestamps. */
export async function adminActivity(config: ReturnType<typeof getConfig>, now: number) {
  const cutoff = now - 90 * DAY
  const players = cosmosContainer(config, 'players')
  const [presence, progress, sessions, deleting] = await Promise.all([
    read<ActivityRow>(players.items, 'SELECT c.userId,c.lastConnectedAt FROM c WHERE c.kind = "inbox-presence" AND c.lastConnectedAt >= @cutoff', cutoff),
    read<ActivityRow>(players.items, 'SELECT c.userId,c._ts FROM c WHERE c.id = "progress" AND c._ts >= @cutoff', Math.floor(cutoff / 1000)),
    process.env.TRACKFORGE_SESSIONS_ENABLED === 'true'
      ? read<ActivityRow>(cosmosContainer(config, 'sessions').items, 'SELECT c.userId,c._ts FROM c WHERE c.kind = "device-session" AND c._ts >= @cutoff', Math.floor(cutoff / 1000))
      : Promise.resolve([] as ActivityRow[]),
    read<DeletionRow>(players.items, 'SELECT c.userId FROM c WHERE c.kind = "account-deletion-job"', cutoff),
  ])
  const lastActivity = new Map<string, number>()
  for (const row of presence) {
    if (typeof row.userId === 'string' && /^[0-9]{1,128}$/.test(row.userId) && Number.isSafeInteger(row.lastConnectedAt)) {
      lastActivity.set(row.userId, Math.max(lastActivity.get(row.userId) ?? 0, row.lastConnectedAt!))
    }
  }
  for (const row of [...progress, ...sessions]) {
    const timestamp = typeof row._ts === 'number' ? row._ts * 1000 : NaN
    if (typeof row.userId === 'string' && /^[0-9]{1,128}$/.test(row.userId) && Number.isSafeInteger(timestamp)) {
      lastActivity.set(row.userId, Math.max(lastActivity.get(row.userId) ?? 0, timestamp))
    }
  }
  const excluded = new Set(deleting.map(row => row.userId).filter((id): id is string => typeof id === 'string'))
  const counts = [7, 30, 90].map(days => ({ days, count: [...lastActivity].filter(([id, at]) => !excluded.has(id) && at >= now - days * DAY).length }))
  return { windows: counts, caveat: 'Approximate activity: daily presence is recorded at most once per UTC day; historical progress and device-session timestamps are proxies, not a complete login or race-event history.' }
}

export async function adminAnalyticsHandler(request: HttpRequest, context: InvocationContext) {
  let origin: string | undefined
  try {
    if (request.headers.get('origin') !== ADMIN_ORIGIN) throw new HttpError(403, 'Origin not allowed.')
    origin = ADMIN_ORIGIN
    if (request.method === 'OPTIONS') return response(204, undefined, origin)
    await authorizeModerator(request)
    if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
    return response(200, await adminActivity(getConfig(), Date.now()), origin)
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
    context.error('Admin analytics unavailable', error instanceof Error ? error.name : 'Unknown error')
    return response(503, { error: 'Admin analytics unavailable.' }, origin)
  }
}

app.http('trackForgeAdminAnalytics', { methods: ['GET', 'OPTIONS'], authLevel: 'anonymous', route: 'trackforge/admin/analytics', handler: adminAnalyticsHandler })
