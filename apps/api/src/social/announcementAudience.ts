import { createHash, randomUUID } from 'node:crypto'
import { INBOX_RETENTION_MS } from '../../../../src/domain/progression/inbox.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'

export const ANNOUNCEMENT_PARTITION = 'admin-announcements-v1'
const CHUNK_SIZE = 4000

export function audienceMember(userId: string): string {
  return createHash('sha256').update(JSON.stringify(['announcement-audience-v1', userId])).digest('hex')
}

export interface AudienceChunk {
  id: string; userId: string; kind: 'announcement-audience'; snapshotId: string
  members: string[]; expiresAt: number; ttl: number; _etag?: string
}

/** A publication references only one completed snapshot. Failed attempts leave no visible messages. */
export async function snapshotAudience(config: ApiConfig, owners: readonly string[], now: number): Promise<string> {
  const snapshotId = randomUUID()
  const members = [...new Set(owners.map(audienceMember))].sort()
  const container = cosmosContainer(config, 'inbox')
  for (let offset = 0; offset < members.length; offset += CHUNK_SIZE) {
    const row: AudienceChunk = { id: `${snapshotId}:${offset}`, userId: ANNOUNCEMENT_PARTITION,
      kind: 'announcement-audience', snapshotId, members: members.slice(offset, offset + CHUNK_SIZE),
      expiresAt: now + INBOX_RETENTION_MS, ttl: INBOX_RETENTION_MS / 1000 }
    await withCosmosRetry(() => container.items.create(row))
  }
  return snapshotId
}

export async function eligibleSnapshots(config: ApiConfig, userId: string, now: number): Promise<Set<string>> {
  const { resources } = await withCosmosRetry(() => cosmosContainer(config, 'inbox').items.query<string>({
    query: 'SELECT VALUE c.snapshotId FROM c WHERE c.kind = "announcement-audience" AND c.expiresAt > @now AND ARRAY_CONTAINS(c.members, @member)',
    parameters: [{ name: '@now', value: now }, { name: '@member', value: audienceMember(userId) }],
  }, { partitionKey: ANNOUNCEMENT_PARTITION }).fetchAll())
  return new Set(resources)
}
