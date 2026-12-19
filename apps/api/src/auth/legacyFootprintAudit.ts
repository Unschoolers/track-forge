import type { Container, FeedOptions, SqlQuerySpec } from '@azure/cosmos'
import { isPlayerId } from '../../../../src/domain/progression/playerIdentity.js'
import { ownsCupRecord } from '../account/accountDeletionContract.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { ANNOUNCEMENT_PARTITION, audienceMember } from '../social/announcementAudience.js'
import { digest, isDigest } from '../tracks/trackBackup.js'

export type LegacyFootprint = 'existing' | 'noEvidence'
type ContainerName = 'players' | 'tracks' | 'records' | 'ghosts' | 'sessions' | 'inbox' | 'cups'
type Row = { id?: unknown; kind?: unknown; leaderboardId?: unknown; userId?: unknown; ghostId?: unknown }
type Read = (name: ContainerName) => Container
const PAGE_SIZE = 64
const MAX_PAGES = 100

/** Read-only evidence only, not permission to link. A noEvidence result is not
 * a snapshot: numeric authentication and all legacy writers need a shared
 * admission fence with linking before it can support a link decision. */
export async function auditLegacyFootprint(config: ApiConfig, owner: string): Promise<LegacyFootprint> {
  return auditLegacyFootprintWithContainers(owner, name => cosmosContainer(config, name))
}

export async function auditLegacyFootprintWithContainers(owner: string, container: Read): Promise<LegacyFootprint> {
  if (!/^[0-9]{1,128}$/.test(owner)) throw new Error('Invalid legacy account subject.')
  let pages = 0
  async function scan(name: ContainerName, spec: SqlQuerySpec, options: FeedOptions,
    match: (row: Row) => boolean = () => true): Promise<boolean> {
    const iterator = container(name).items.query<Row>(spec, { ...options, maxItemCount: PAGE_SIZE })
    do {
      if (++pages > MAX_PAGES) throw new Error('Legacy footprint audit exceeded its read budget.')
      const result = await withCosmosRetry(() => iterator.fetchNext())
      if (!Array.isArray(result.resources)) throw new Error('Legacy footprint audit received an invalid page.')
      if (result.resources.some(match)) return true
    } while (iterator.hasMoreResults())
    return false
  }
  const parameters = [{ name: '@owner', value: owner }]
  const anyOwner = { query: 'SELECT c.id FROM c WHERE c.userId = @owner OR c.owner = @owner', parameters }
  if (await scan('players', { query: 'SELECT c.id FROM c', parameters: [] }, { partitionKey: owner })) return 'existing'
  for (const name of ['players', 'tracks', 'records', 'ghosts', 'sessions', 'inbox', 'cups'] as const) {
    if (await scan(name, anyOwner, {})) return 'existing'
  }
  if (await scan('players', { query: 'SELECT c.id FROM c WHERE c.kind = "friend-list" AND ARRAY_CONTAINS(c.edges, @peer, true)',
    parameters: [{ name: '@peer', value: { peer: owner } }] }, {})) return 'existing'
  if (await scan('inbox', { query: 'SELECT c.id FROM c WHERE c.kind = "announcement-audience" AND ARRAY_CONTAINS(c.members, @member)',
    parameters: [{ name: '@member', value: audienceMember(owner) }] }, { partitionKey: ANNOUNCEMENT_PARTITION })) return 'existing'
  const sync = digest(JSON.stringify(['personal-sync', owner]))
  if (await scan('ghosts', { query: 'SELECT c.id FROM c', parameters: [] }, { partitionKey: sync })) return 'existing'
  const legacyCup = { query: 'SELECT c.id,c.kind,c.leaderboardId,c.userId FROM c WHERE c.kind = "casual-cup-best" AND NOT IS_DEFINED(c.userId)', parameters: [] }
  if (await scan('records', legacyCup, {}, row => {
    if (typeof row.id !== 'string' || row.kind !== 'casual-cup-best' || !isDigest(row.leaderboardId) || row.userId !== undefined)
      throw new Error('Invalid legacy Cup history.')
    return ownsCupRecord({ id: row.id, kind: row.kind, leaderboardId: row.leaderboardId }, owner)
  })) return 'existing'
  // Every retained verified ghost must have a matching valid owner-bearing
  // best record; an orphan cannot be attributed from its hash alone.
  const knownGhosts = new Set<string>()
  if (await scan('records', { query: 'SELECT c.id,c.kind,c.leaderboardId,c.userId FROM c WHERE c.kind = "verified-best"', parameters: [] }, {}, row => {
    if (row.kind !== 'verified-best' || !isPlayerId(row.userId) || !isDigest(row.leaderboardId) ||
        row.id !== digest(JSON.stringify(['player', row.userId]))) throw new Error('Invalid verified record history.')
    knownGhosts.add(digest(JSON.stringify([row.leaderboardId, row.id])))
    return row.userId === owner
  })) return 'existing'
  await scan('ghosts', { query: 'SELECT c.id,c.ghostId FROM c WHERE c.kind = "verified-ghost"', parameters: [] }, {}, row => {
    if (!isDigest(row.ghostId) || !knownGhosts.has(row.ghostId)) throw new Error('Legacy ghost history cannot be attributed completely.')
    return false
  })
  return 'noEvidence'
}
