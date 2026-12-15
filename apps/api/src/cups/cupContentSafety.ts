import { HTTP_STATUS } from '../http/httpStatus.js'
import type { WeeklyRoundGhost } from '../../../../src/domain/race/weeklyCupGhost.js'
import type { Container } from '@azure/cosmos'
import { isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/http.js'
import { digest } from '../tracks/trackBackup.js'

export interface CupContent {
  id: string
  kind: string
  name: string
  timeMs: number
  ghosts?: readonly WeeklyRoundGhost[]
  creatorKey?: string
  moderated?: boolean
  _etag?: string
}

export type CupReviewMetadata = Pick<CupContent, 'id' | 'kind' | 'name' | '_etag'>

/** Legacy records are only attributable within a board; never infer identity from a display name. */
export function legacyCupCreator(row: CupContent): string {
  return digest(JSON.stringify(['legacy-cup-creator', row.id]))
}

export function cupRevision(row: Pick<CupContent, 'id' | '_etag'>): string {
  if (!row._etag) throw new Error('Cup record missing ETag.')
  return digest(JSON.stringify(['cup-entry', row.id, row._etag]))
}

export function cupIdentityHidden(row: CupContent, blocked: ReadonlySet<string>, suspended: ReadonlySet<string>): boolean {
  return row.moderated === true || blocked.has(legacyCupCreator(row)) ||
    (row.creatorKey !== undefined && (blocked.has(row.creatorKey) || suspended.has(row.creatorKey)))
}

export async function readCupContent(container: Container, boardId: string, entryId: string): Promise<CupContent | undefined> {
  try {
    const { resource } = await withCosmosRetry(() => container.item(entryId, boardId).read<CupContent>())
    return resource?.kind === 'casual-cup-best' ? resource : undefined
  } catch (error) { if (!isNotFoundError(error)) throw error; return undefined }
}

/** List-only projection: Cup ghosts can be large, while revision checks need only id and ETag. */
export async function readCupReviewMetadata(container: Container, boardId: string, entryId: string): Promise<CupReviewMetadata | undefined> {
  const result = await withCosmosRetry(() => container.items.query<CupReviewMetadata>({
    query: 'SELECT TOP 1 c.id,c.kind,c.name,c._etag FROM c WHERE c.id = @id AND c.kind = @kind',
    parameters: [{ name: '@id', value: entryId }, { name: '@kind', value: 'casual-cup-best' }],
  }, { partitionKey: boardId, maxItemCount: 1 }).fetchAll())
  return result.resources[0]
}

export async function hideCupContent(container: Container, boardId: string, entryId: string, revision: string): Promise<void> {
  const row = await readCupContent(container, boardId, entryId)
  if (!row) throw new HttpError(HTTP_STATUS.conflict, 'The reported Cup entry is no longer available.')
  if (row.moderated) return
  const etag = row._etag
  if (!etag) throw new Error('Cup record missing ETag.')
  if (cupRevision(row) !== revision) throw new HttpError(HTTP_STATUS.conflict, 'The reported Cup entry has changed.')
  try {
    // Preserve scores, standings and reward settlement; withhold only the submitted identity and replay.
    await withCosmosRetry(() => container.item(entryId, boardId).replace({ ...row, moderated: true },
      { accessCondition: { type: 'IfMatch', condition: etag } }))
  } catch (error) {
    if (isPreconditionFailedError(error) || isNotFoundError(error)) throw new HttpError(HTTP_STATUS.conflict, 'The reported Cup entry has changed.')
    throw error
  }
}
