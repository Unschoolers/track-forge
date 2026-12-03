import type { Container, FeedOptions, SqlQuerySpec } from '@azure/cosmos'
import { cosmosContainer } from './cloudCosmos.js'
import type { ApiConfig } from './config.js'
import { isNotFoundError, withCosmosRetry } from './cosmosErrors.js'
import { deletionJobId, ownsCupRecord } from './accountDeletionContract.js'
import { digest, isDigest } from './trackBackup.js'
import { erasePublicTrackVote, publicTrackVoteId } from './trackMarketplace.js'

type Row = { id: string; _etag: string; kind?: string; userId?: string; owner?: string; trackId?: string; leaderboardId?: string; ghostId?: string }
const projection = 'SELECT c.id,c._etag,c.kind,c.userId,c.owner,c.trackId,c.leaderboardId,c.ghostId FROM c WHERE '

function readRows(container: Container, where: string, parameters: SqlQuerySpec['parameters'], options: FeedOptions = {}) {
  return withCosmosRetry(() => container.items.query<Row>({ query: projection + where, parameters }, options).fetchAll()).then(result => result.resources)
}
function readOwner(container: Container, userId: string, partitionKey?: string) {
  return readRows(container, 'c.userId = @user', [{ name: '@user', value: userId }], partitionKey ? { partitionKey } : {})
}
async function deleteOwned(container: Container, row: Row, partition: string) {
  if (typeof row.id !== 'string' || !row.id || typeof row._etag !== 'string' || !row._etag || !partition) throw new Error('Invalid account data address.')
  try {
    await withCosmosRetry(() => container.item(row.id, partition).delete({ accessCondition: { type: 'IfMatch', condition: row._etag } }))
  } catch (error) { if (!isNotFoundError(error)) throw error }
}

/** Trusted only for the authenticated job owner. Metadata queries never return backup/replay content. */
export async function purgeAccountData(config: ApiConfig, userId: string): Promise<void> {
  if (!/^[0-9]{1,128}$/.test(userId)) throw new Error('Invalid account owner.')
  const players = cosmosContainer(config, 'players')
  const tracks = cosmosContainer(config, 'tracks')
  const records = cosmosContainer(config, 'records')
  const ghosts = cosmosContainer(config, 'ghosts')
  const sessions = cosmosContainer(config, 'sessions')
  const registry = 'player-name-registry-v1'

  for (const row of await readOwner(sessions, userId)) {
    if (row.userId !== userId || row.kind !== 'device-session' || !/^[a-f0-9]{32}$/.test(row.id)) throw new Error('Invalid account session.')
    await deleteOwned(sessions, row, row.id)
  }

  // Legacy Cup bests have only a deterministic scoped hash, not a userId.
  // Match it against the authenticated owner before any delete. Anonymous
  // aggregate podium cutoffs do not identify the deleted account.
  const cup = await readRows(records, 'c.kind = @kind AND (c.userId = @user OR NOT IS_DEFINED(c.userId))',
    [{ name: '@kind', value: 'casual-cup-best' }, { name: '@user', value: userId }])
  for (const row of cup) {
    if (row.leaderboardId && ownsCupRecord({ ...row, kind: row.kind ?? '', leaderboardId: row.leaderboardId }, userId)) await deleteOwned(records, row, row.leaderboardId)
  }

  const syncPartition = digest(JSON.stringify(['personal-sync', userId]))
  for (const row of await readOwner(records, userId)) {
    if (row.userId !== userId || !isDigest(row.leaderboardId)) throw new Error('Invalid account record.')
    if (row.kind === 'verified-best' && row.id === digest(JSON.stringify(['player', userId]))) {
      // Remove all old content versions in this verified record's private
      // account/category partition before removing the discovery pointer.
      const ghostId = digest(JSON.stringify([row.leaderboardId, row.id]))
      const versions = await readRows(ghosts, 'c.ghostId = @id AND c.kind = @kind',
        [{ name: '@id', value: ghostId }, { name: '@kind', value: 'verified-ghost' }], { partitionKey: ghostId })
      for (const version of versions) {
        if (version.kind !== 'verified-ghost' || version.ghostId !== ghostId || !isDigest(version.id)) throw new Error('Invalid account ghost version.')
        await deleteOwned(ghosts, version, ghostId)
      }
    } else if (row.kind !== 'personal-sync' || row.leaderboardId !== syncPartition) {
      throw new Error('Unknown account record.')
    }
    await deleteOwned(records, row, row.leaderboardId)
  }
  for (const row of await readOwner(tracks, userId)) {
    if (row.kind === 'public-track-vote') {
      if (row.userId !== userId || !isDigest(row.trackId) || row.id !== publicTrackVoteId(userId)) throw new Error('Invalid account vote.')
      await erasePublicTrackVote(tracks, userId, row.trackId)
      continue
    }
    if (row.userId !== userId || !isDigest(row.trackId) ||
        (row.kind === 'public-track'
          ? row.id !== 'published'
          : !isDigest(row.id) && (row.kind !== 'personal-sync' || row.trackId !== syncPartition)) ||
        (row.kind !== 'private-track-revision' && row.kind !== 'public-track' &&
          (row.kind !== 'personal-sync' || row.trackId !== syncPartition))) throw new Error('Invalid account track.')
    await deleteOwned(tracks, row, row.trackId)
  }
  for (const row of await readOwner(ghosts, userId, syncPartition)) {
    if (row.userId !== userId || row.kind !== 'personal-sync' || row.ghostId !== syncPartition || !isDigest(row.id)) throw new Error('Invalid account ghost.')
    await deleteOwned(ghosts, row, syncPartition)
  }

  const registered = await readRows(players, 'c.userId = @registry AND c.owner = @user', [
    { name: '@registry', value: registry }, { name: '@user', value: userId },
  ], { partitionKey: registry })
  for (const row of registered) {
    if (row.userId !== registry || row.owner !== userId || !((row.kind === 'player-name-owner' && row.id === 'owner:' + digest(userId)) ||
        (row.kind === 'player-name-reservation' && /^name:[a-f0-9]{64}$/.test(row.id)))) throw new Error('Invalid account name reservation.')
    await deleteOwned(players, row, registry)
  }
  for (const row of await readOwner(players, userId, userId)) {
    if (row.userId !== userId) throw new Error('Invalid account item.')
    if (row.id !== deletionJobId) await deleteOwned(players, row, userId)
  }
}
