import { HTTP_STATUS } from '../http/httpStatus.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { cosmosTrackMetadata, cosmosGhostContent } from '../tracks/trackStorage.js'
import { TrackBackups } from '../tracks/trackBackup.js'
import { MAX_GHOST_BYTES, RankedRecords, type RankedRecord, type RankedRecordStore, type StoredRecord, type VerifiedRace } from './raceRecords.js'
import { HttpError } from '../http/http.js'
import { TrackMarketplace, cosmosTrackMarketplace } from '../marketplace/trackMarketplace.js'
import { cosmosPublicContentSafety } from '../moderation/publicContentSafety.js'
import { configuredGhostSigner } from '../verification/verifiedGhostCertificate.js'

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
export function recordsEnabled(): boolean {
  return process.env.TRACKFORGE_ENABLED === 'true'
}
export function rankedRecords(config: ApiConfig): RankedRecords {
  return new RankedRecords(cosmosTrackMetadata(config), cosmosRankedRecords(config), cosmosGhostContent(config, MAX_GHOST_BYTES))
}

/** Internal verifier integration only. No route invokes this function yet. */
export async function commitVerifiedRaceRecord(config: ApiConfig, race: VerifiedRace, now: number) {
  if (!recordsEnabled()) throw new HttpError(HTTP_STATUS.notFound, 'Not found.')
  await requireAccountNotDeleting(config, race.userId)
  return rankedRecords(config).commit(race, now)
}

/** Trusted internal published-revision access. No public record route invokes
 * this function. Both accounts must remain eligible at submission time. */
export async function requirePublicRaceRevision(config: ApiConfig, userId: string, trackId: string, revision: string) {
  await requireAccountNotDeleting(config, userId)
  const marketplace = new TrackMarketplace(cosmosTrackMarketplace(config), undefined, cosmosPublicContentSafety(config))
  const publication = await marketplace.rankedRevision(userId, trackId, revision)
  await requireAccountNotDeleting(config, publication.publisher)
  return publication
}

export async function commitPublicVerifiedRaceRecord(config: ApiConfig, race: VerifiedRace & { readonly proofHash: string }, now: number) {
  if (!recordsEnabled()) throw new HttpError(HTTP_STATUS.notFound, 'Not found.')
  return rankedRecords(config).commitPublic(race, now, async () => {
    await requirePublicRaceRevision(config, race.userId, race.category.trackId, race.category.revision)
  }, configuredGhostSigner())
}

/** Exact owner-only private backup revision; never trust the caller's local ID
 * or a client-supplied result. Shared publication authorization is separate. */
export async function requireOwnedRaceRevision(config: ApiConfig, userId: string, trackId: string, revision: string) {
  await requireAccountNotDeleting(config, userId)
  const content = await new TrackBackups(cosmosTrackMetadata(config)).restore(userId, trackId, revision)
  return { content }
}
export async function commitOwnedVerifiedRaceRecord(config: ApiConfig, race: VerifiedRace & { readonly proofHash: string }, now: number) {
  if (!recordsEnabled()) throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Cloud service temporarily unavailable.')
  return rankedRecords(config).commitOwnedVerified(race, now, () => requireAccountNotDeleting(config, race.userId), configuredGhostSigner())
}
