import { randomUUID } from 'node:crypto'
import { cosmosContainer } from '../../infrastructure/cloudCosmos.js'
import { getConfig } from '../../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../../infrastructure/cosmosErrors.js'
import { HttpError } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { incidentTrackingId, trackingUpdate, type IncidentTracking, type TrackingUpdate } from './incidentTracking.js'
import type { IncidentGroup } from './incidentQuery.js'

const PARTITION = 'admin-incident-tracking'
const TTL_SECONDS = 90 * 24 * 60 * 60
interface Document extends IncidentTracking { id: string; userId: string; kind: 'admin-incident-tracking'; ttl: number; _etag?: string }
export interface IncidentTrackingStore {
  read(group: IncidentGroup): Promise<IncidentTracking | undefined>
  save(group: IncidentGroup, update: TrackingUpdate, expectedRevision: string | undefined): Promise<IncidentTracking>
}

function conflict(): never { throw new HttpError(HTTP_STATUS.conflict, 'Incident tracking changed. Reload before saving.') }

function publicTracking(row: Document): IncidentTracking {
  if (!row._etag || typeof row.revision !== 'string' || !/^[0-9a-f-]{36}$/.test(row.revision) ||
    typeof row.updatedAt !== 'string' || !Number.isFinite(Date.parse(row.updatedAt))) throw new Error('Invalid incident tracking record.')
  return { ...trackingUpdate({ ...row }, Date.now()), revision: row.revision, updatedAt: row.updatedAt }
}

export function cosmosIncidentTracking(): IncidentTrackingStore {
  const container = () => cosmosContainer(getConfig(), 'inbox')
  async function readDocument(group: IncidentGroup) {
    const id = incidentTrackingId(group)
    try {
      const row = (await withCosmosRetry(() => container().item(id, PARTITION).read<Document>())).resource
      if (row && (row.id !== id || row.userId !== PARTITION || row.kind !== PARTITION)) throw new Error('Invalid incident tracking record.')
      return row
    } catch (error) { if (isNotFoundError(error)) return undefined; throw error }
  }
  return {
    async read(group) {
      const row = await readDocument(group)
      return row ? publicTracking(row) : undefined
    },
    async save(group, update, expectedRevision) {
      const previous = await readDocument(group)
      if (previous?.revision !== expectedRevision) return conflict()
      const next: Document = { ...update, id: incidentTrackingId(group), userId: PARTITION, kind: PARTITION,
        ttl: TTL_SECONDS, updatedAt: new Date().toISOString(), revision: randomUUID() }
      try {
        if (previous) {
          if (!previous._etag) throw new Error('Invalid incident tracking record.')
          await withCosmosRetry(() => container().item(next.id, PARTITION).replace(next, { accessCondition: { type: 'IfMatch', condition: previous._etag ?? '' } }))
        } else await withCosmosRetry(() => container().items.create(next))
      } catch (error) { if (isConflictError(error) || isPreconditionFailedError(error)) return conflict(); throw error }
      return { ...update, revision: next.revision, updatedAt: next.updatedAt }
    },
  }
}
