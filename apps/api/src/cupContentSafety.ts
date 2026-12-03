import type { WeeklyRoundGhost } from '../../../src/domain/race/weeklyCupGhost.js'
import type { Container } from '@azure/cosmos'
import { isNotFoundError, isPreconditionFailedError, withCosmosRetry } from './cosmosErrors.js'
import { HttpError } from './http.js'
import { digest } from './trackBackup.js'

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

/** Legacy records are only attributable within a board; never infer identity from a display name. */
export function legacyCupCreator(row: CupContent): string {
  return digest(JSON.stringify(['legacy-cup-creator', row.id]))
}

export function cupRevision(row: CupContent): string {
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

export async function hideCupContent(container: Container, boardId: string, entryId: string, revision: string): Promise<void> {
  const row = await readCupContent(container, boardId, entryId)
  if (!row) throw new HttpError(409, 'The reported Cup entry is no longer available.')
  if (row.moderated) return
  if (cupRevision(row) !== revision) throw new HttpError(409, 'The reported Cup entry has changed.')
  try {
    // Preserve scores, standings and reward settlement; withhold only the submitted identity and replay.
    await withCosmosRetry(() => container.item(entryId, boardId).replace({ ...row, moderated: true },
      { accessCondition: { type: 'IfMatch', condition: row._etag! } }))
  } catch (error) {
    if (isPreconditionFailedError(error) || isNotFoundError(error)) throw new HttpError(409, 'The reported Cup entry has changed.')
    throw error
  }
}
