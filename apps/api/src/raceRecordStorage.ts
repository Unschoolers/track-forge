import { cosmosContainer } from './cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'
import type { ApiConfig } from './config.js'
import { cosmosTrackMetadata, cosmosGhostContent } from './trackStorage.js'
import { MAX_GHOST_BYTES, RankedRecords, type RankedRecord, type RankedRecordStore, type StoredRecord, type VerifiedRace } from './raceRecords.js'
import { HttpError } from './http.js'

export function cosmosRankedRecords(config: ApiConfig): RankedRecordStore {
  const container = cosmosContainer(config, 'records')
  return {
    async read(leaderboardId, id) {
      try {
        const { resource } = await withCosmosRetry(() => container.item(id, leaderboardId).read<StoredRecord>())
        if (resource && !resource._etag) throw new Error('Ranked record is missing its ETag.')
        return resource ?? null
      } catch (error) {
        if (isNotFoundError(error)) return null
        throw error
      }
    },
    async create(record) {
      try { await container.items.create(record); return true }
      catch (error) { if (isConflictError(error)) return false; throw error }
    },
    async replace(record, etag) {
      try {
        await container.item(record.id, record.leaderboardId).replace(record, {
          accessCondition: { type: 'IfMatch', condition: etag },
        })
        return true
      } catch (error) { if (isPreconditionFailedError(error)) return false; throw error }
    },
    async top(leaderboardId, userId, trackId, revision) {
      const result = await container.items.query<RankedRecord>({
        query: "SELECT TOP 25 * FROM c WHERE c.leaderboardId = @board AND c.kind = @kind AND c.userId = @userId AND c.category.trackId = @trackId AND c.category.revision = @revision ORDER BY c.timeMicros ASC",
        parameters: [{ name: '@board', value: leaderboardId }, { name: '@kind', value: 'verified-best' },
          { name: '@userId', value: userId }, { name: '@trackId', value: trackId }, { name: '@revision', value: revision }],
      }, { partitionKey: leaderboardId, maxItemCount: 25 }).fetchAll()
      return result.resources
    },
  }
}
export function recordsPreviewEnabled(): boolean {
  return process.env.TRACKFORGE_RECORDS_ENABLED === 'true' && process.env.TRACKFORGE_TRACKS_ENABLED === 'true'
}
export function requirePreviewUser(userId: string): void {
  if (!(process.env.TRACKFORGE_TRACK_PREVIEW_USERS ?? '').split(',').map(id => id.trim()).includes(userId)) {
    throw new HttpError(403, 'Records preview is not authorized for this account.')
  }
}
export function rankedRecords(config: ApiConfig): RankedRecords {
  return new RankedRecords(cosmosTrackMetadata(config), cosmosRankedRecords(config), cosmosGhostContent(config, MAX_GHOST_BYTES))
}

/** Internal verifier integration only. No route invokes this function yet. */
export async function commitVerifiedRaceRecord(config: ApiConfig, race: VerifiedRace, now: number) {
  if (!recordsPreviewEnabled()) throw new HttpError(404, 'Not found.')
  requirePreviewUser(race.userId)
  return rankedRecords(config).commit(race, now)
}
